import { maxListingPhotoBytes } from "../shared/listing-edit";

const imageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

export function validateListingPhotos(files: File[]): string | null {
  const invalid = files.find((file) =>
    file.type ? !imageTypes.has(file.type) : !/\\.(jpe?g|png|webp)$/i.test(file.name),
  );
  return invalid
    ? `Файл «${invalid.name}» не подходит. Используйте JPEG, PNG или WebP.`
    : null;
}

export async function prepareListingPhotos(files: File[]): Promise<File[]> {
  if (files.reduce((total, file) => total + file.size, 0) <= maxListingPhotoBytes) {
    return files;
  }

  const target = Math.floor(maxListingPhotoBytes / files.length);
  const prepared: File[] = [];
  for (const file of files) {
    if (file.size <= target) {
      prepared.push(file);
      continue;
    }
    try {
      if (typeof createImageBitmap !== "function") throw new Error("Image compression is unavailable");
      const image = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      let blob: Blob | null = null;
      try {
        for (const size of [2000, 1600, 1200, 900, 640, 480, 320]) {
          const scale = Math.min(1, size / Math.max(image.width, image.height));
          canvas.width = Math.max(1, Math.round(image.width * scale));
          canvas.height = Math.max(1, Math.round(image.height * scale));
          context?.drawImage(image, 0, 0, canvas.width, canvas.height);
          blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, "image/webp", 0.82),
          );
          if (blob && blob.size <= target) break;
        }
      } finally {
        image.close();
      }
      if (context && blob && blob.size <= target) {
        const name = file.name.replace(/\\.[^.]+$/, "") + ".webp";
        prepared.push(new File([blob], name, { type: "image/webp", lastModified: file.lastModified }));
        continue;
      }
    } catch {
      // Report the specific file below; do not silently upload an oversized original.
    }
    throw new Error(`Не удалось уменьшить файл «${file.name}» до допустимого размера. Выберите фотографию меньшего размера.`);
  }
  return prepared;
}
