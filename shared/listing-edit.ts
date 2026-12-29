export const maxListingPhotos = 12;
export const maxListingPhotoBytes = 5 * 1024 * 1024;

export type ListingEditFields = {
  title: string;
  description: string;
  category: string;
  city: string;
  serviceAreaType: "selected" | "coast" | "country" | "online";
  serviceCities: string[];
  price: number | null;
  negotiablePrice: boolean;
  exchange: boolean;
  unit: string;
  telegram: string;
  viber: string;
};

export type ListingEditorData = ListingEditFields & {
  id: string;
  revision: number;
  photos: string[];
  imported: boolean;
};

export type ListingPhotoSelection = { keep: string } | { upload: number };

export type ListingUpdate = ListingEditFields & {
  revision: number;
  photos: ListingPhotoSelection[];
};
