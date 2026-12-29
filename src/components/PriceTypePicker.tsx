import { PRICE_TYPES, priceTypeLabel, type PriceType } from "../../shared/listing-price";
import { useUiText } from "../lib";

export function PriceTypePicker({
  value,
  onChange,
}: {
  value: PriceType;
  onChange: (value: PriceType) => void;
}) {
  const tr = useUiText();
  return (
    <fieldset className="price-type-picker">
      <legend>{tr("Цена или условия")}</legend>
      <div>
        {PRICE_TYPES.map((type) => (
          <label key={type}>
            <input
              type="radio"
              name="priceType"
              value={type}
              checked={value === type}
              onChange={() => onChange(type)}
            />
            <span>{tr(priceTypeLabel[type] ?? "Указать цену")}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
