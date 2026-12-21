import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ImagePlus, Pencil, Star, Trash2 } from "lucide-react";
import {
  maxListingPhotoBytes,
  maxListingPhotos,
  type ListingEditorData,
  type ListingPhotoSelection,
  type ListingUpdate,
} from "../../shared/listing-edit";
import { listingPriceUnits } from "../../shared/assistant-stream";
import { CATEGORIES } from "../../shared/types";
import { api, json, useI18n, useToast, useUiText } from "../lib";
import { categoryName } from "../market-copy";
import { ListingPhoto } from "./ListingPhoto";
import { ServiceAreaPicker } from "./ServiceAreaPicker";
import { ErrorState, Field, FormError, Loading, Modal } from "./ui";

type Photo = { key: string } & ({ url: string } | { file: File });
const imageTypes = ["image/jpeg", "image/png", "image/webp"];

function PhotoPreview({ photo, alt }: { photo: Photo; alt: string }) {
  const [preview, setPreview] = useState("");
  const file = "file" in photo ? photo.file : undefined;
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const url = "url" in photo ? photo.url : preview;
  return url && <ListingPhoto src={url} alt={alt} preview />;
}

async function preparePhotos(files: File[]) {
  if (files.reduce((total, file) => total + file.size, 0) <= maxListingPhotoBytes) {
    return files;
  }
  const target = Math.floor(maxListingPhotoBytes / files.length);
  const result: Blob[] = [];
  for (const file of files) {
    if (file.size <= target) {
      result.push(file);
      continue;
    }
    try {
      const image = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      let blob: Blob | null = null;
      try {
        for (const size of [1600, 1200, 900, 640, 480, 320]) {
          const scale = Math.min(1, size / Math.max(image.width, image.height));
          canvas.width = Math.max(1, Math.round(image.width * scale));
          canvas.height = Math.max(1, Math.round(image.height * scale));
          context?.drawImage(image, 0, 0, canvas.width, canvas.height);
          blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, "image/webp", 0.84),
          );
          if (blob && blob.size <= target) break;
        }
      } finally {
        image.close();
      }
      if (context && blob && blob.size <= target) {
        result.push(blob);
        continue;
      }
    } catch {
      // The user can still save a smaller batch if browser compression fails.
    }
    throw new Error("Порог загрузки — 5 МБ. Выберите файлы меньшего размера.");
  }
  return result;
}

export function ListingEditor({ id, close }: { id: string; close: () => void }) {
  const tr = useUiText();
  const path = `/listings/${encodeURIComponent(id)}`;
  const edit = useQuery({
    queryKey: ["listing-editor", id],
    queryFn: ({ signal }) => api<ListingEditorData>(`${path}/edit`, { signal }),
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  if (edit.data) return <ListingEditorForm data={edit.data} path={path} close={close} />;
  return (
    <Modal title={tr("Редактировать объявление")} className="publication-modal" onClose={close}>
      {edit.isPending ? <Loading /> : <ErrorState error={edit.error} retry={edit.refetch} />}
    </Modal>
  );
}

function ListingEditorForm({
  data,
  path,
  close,
}: {
  data: ListingEditorData;
  path: string;
  close: () => void;
}) {
  const tr = useUiText();
  const { language } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [photos, setPhotos] = useState<Photo[]>(() =>
    data.photos.map((url) => ({ key: url, url })),
  );
  const [photoError, setPhotoError] = useState("");
  const [negotiablePrice, setNegotiablePrice] = useState(data.negotiablePrice);
  const priceInput = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const replaceKey = useRef<string | null>(null);
  const nextKey = useRef(0);
  const units = [...new Set([...listingPriceUnits, data.unit])];
  const save = useMutation({
    mutationFn: async (values: FormData) => {
      const files: File[] = [];
      const selection = photos.map<ListingPhotoSelection>((photo) => {
        if ("url" in photo) return { keep: photo.url };
        return { upload: files.push(photo.file) - 1 };
      });
      const value = (name: string) => String(values.get(name) ?? "").trim();
      const payload: ListingUpdate = {
        revision: data.revision,
        title: value("title"),
        description: value("description"),
        category: value("category"),
        city: value("city"),
        serviceAreaType: value("serviceAreaType") as ListingUpdate["serviceAreaType"],
        serviceCities: JSON.parse(value("serviceCities") || "[]") as string[],
        price: negotiablePrice || value("price") === "" ? null : Number(value("price")),
        negotiablePrice,
        unit: value("unit"),
        telegram: value("telegram"),
        viber: value("viber"),
        photos: selection,
      };
      let body: BodyInit = json(payload);
      if (files.length) {
        const upload = new FormData();
        upload.set("data", json(payload));
        const prepared = await preparePhotos(files);
        prepared.forEach((file, index) => upload.append("photos", file, files[index].name));
        body = upload;
      }
      await api(path, { method: "PATCH", body });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries();
      toast(tr("Объявление обновлено"), "success");
      close();
    },
  });
  function pick(key: string | null) {
    if (!input.current) return;
    replaceKey.current = key;
    input.current.multiple = key === null;
    input.current.click();
  }
  function select(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length) return;
    if (files.some((file) =>
      file.type ? !imageTypes.includes(file.type) : !/\.(jpe?g|png|webp)$/i.test(file.name),
    )) {
      setPhotoError("Загрузите фотографии в формате JPEG, PNG или WebP.");
      return;
    }
    if (replaceKey.current === null && photos.length + files.length > maxListingPhotos) {
      setPhotoError(tr("Можно добавить не больше {0} фотографий.", maxListingPhotos));
      return;
    }
    const next = files.map((file) => ({ file, key: `new-${nextKey.current++}` }));
    const key = replaceKey.current;
    setPhotos(key === null ? [...photos, ...next] : photos.map((photo) =>
      photo.key === key ? next[0] : photo,
    ));
    setPhotoError("");
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save.mutate(new FormData(event.currentTarget));
  }
  return (
    <Modal
      title={tr("Редактировать объявление")}
      className="publication-modal listing-editor"
      onClose={() => { if (!save.isPending) close(); }}
    >
      <form className="form-stack" onSubmit={submit}>
        <fieldset className="listing-editor-fields form-stack" disabled={save.isPending}>
          <Field label={tr("Название предложения")}>
            <input name="title" defaultValue={data.title} maxLength={120} required />
          </Field>
          <Field label={tr("Описание")}>
            <textarea name="description" defaultValue={data.description} rows={4} maxLength={5000} required />
          </Field>
          <div className="listing-editor-columns">
            <Field label={tr("Категория")}>
              <select name="category" defaultValue={data.category} required>
                {CATEGORIES.filter(({ id }) => id !== "all").map(({ id }) => (
                  <option key={id} value={id}>{categoryName(id, language)}</option>
                ))}
              </select>
            </Field>
            <ServiceAreaPicker defaultCities={data.serviceCities} defaultType={data.serviceAreaType} />
            <div className="price-field-with-toggle">
              <Field label={tr("Цена в евро")}>
                <input ref={priceInput} name="price" type="number" inputMode="decimal" min={0} max={1000000}
                  step="0.01" defaultValue={data.price ?? ""} required={!data.imported && !negotiablePrice} />
              </Field>
              <label className="negotiable-price-toggle">
                <input type="checkbox" name="negotiablePrice" checked={negotiablePrice}
                  aria-label={tr("Договорная цена")}
                  onChange={(event) => {
                    setNegotiablePrice(event.currentTarget.checked);
                    if (event.currentTarget.checked && priceInput.current) priceInput.current.value = "";
                  }} />
                <span>{tr("Договорная цена")}</span>
              </label>
            </div>
            <Field label={tr("Единица цены")}>
              <select name="unit" defaultValue={data.unit}>
                {units.map((unit) => <option key={unit} value={unit}>{tr(unit)}</option>)}
              </select>
            </Field>
          </div>
          <section className="listing-editor-media" aria-label={tr("Фотографии")}>
            <div className="listing-editor-media-head">
              <div>
                <h3>{tr("Фотографии")}</h3>
                <p>{tr("JPEG, PNG или WebP")}</p>
              </div>
              <span className="listing-editor-count" aria-live="polite">{photos.length} / {maxListingPhotos}</span>
            </div>
            <input ref={input} hidden type="file" accept={imageTypes.join(",")} onChange={select} />
            <div className="listing-editor-photos">
              {photos.map((photo, index) => (
                <div key={photo.key} className="listing-editor-photo">
                  <div className="listing-editor-preview">
                    <PhotoPreview photo={photo} alt={tr("Фото {0}", index + 1)} />
                    {index === 0 && <span>{tr("Обложка")}</span>}
                  </div>
                  <div className="listing-editor-photo-actions">
                    <button type="button" className="icon-button" onClick={() => pick(photo.key)}
                      aria-label={tr("Заменить фото {0}", index + 1)} title={tr("Заменить фото")}>
                      <Pencil size={16} />
                    </button>
                    <button type="button" className="icon-button"
                      onClick={() => {
                        setPhotos(photos.filter((item) => item.key !== photo.key));
                        setPhotoError("");
                      }}
                      aria-label={tr("Удалить фото {0}", index + 1)} title={tr("Удалить фото")}>
                      <Trash2 size={16} />
                    </button>
                    {index > 0 && (
                      <button type="button" className="icon-button"
                        onClick={() => setPhotos([photo, ...photos.filter((item) => item.key !== photo.key)])}
                        aria-label={tr("Сделать фото {0} обложкой", index + 1)} title={tr("Сделать обложкой")}>
                        <Star size={16} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {photos.length < maxListingPhotos && (
                <button className="listing-editor-add" type="button" onClick={() => pick(null)}>
                  <ImagePlus size={21} /> {tr("Добавить фото")}
                </button>
              )}
            </div>
            <FormError message={photoError} />
          </section>
          <div className="listing-editor-columns">
            <Field label="Telegram">
              <input name="telegram" placeholder="@username" autoComplete="off" maxLength={64} defaultValue={data.telegram} />
            </Field>
            <Field label="Viber">
              <input name="viber" type="tel" placeholder="+382…" autoComplete="off" maxLength={32} defaultValue={data.viber} />
            </Field>
          </div>
        </fieldset>
        <FormError message={save.error?.message} />
        <div className="listing-editor-submit">
          <button className="button secondary" type="button" onClick={close} disabled={save.isPending}>{tr("Отмена")}</button>
          <button className="button primary" type="submit" disabled={save.isPending} aria-busy={save.isPending}>
            <Check size={17} /> {save.isPending ? tr("Сохраняем…") : tr("Сохранить изменения")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
