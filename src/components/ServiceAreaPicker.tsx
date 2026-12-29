import { useState } from "react";
import { CITIES } from "../../shared/types";
import { COASTAL_CITIES, ONLINE, expandServiceArea, type ServiceAreaType } from "../../shared/service-area";
import { cityName } from "../market-copy";
import { useI18n, useUiText } from "../lib";

export function ServiceAreaPicker({
  defaultCities,
  defaultType = "selected",
  allowOnline = true,
}: {
  defaultCities: string[];
  defaultType?: ServiceAreaType;
  allowOnline?: boolean;
}) {
  const tr = useUiText();
  const { language } = useI18n();
  const [type, setType] = useState<ServiceAreaType>(defaultType);
  const [cities, setCities] = useState<string[]>(() => {
    const known = defaultCities.filter((city) => city !== ONLINE);
    return known.length ? known : ["Будва"];
  });
  const selected = expandServiceArea(type, cities);
  const options = CITIES.filter((city) => city !== "Вся Черногория");
  return (
    <div className="service-area-picker">
      <input type="hidden" name="serviceAreaType" value={type} />
      <input type="hidden" name="city" value={selected[0] ?? ""} />
      <input type="hidden" name="serviceCities" value={JSON.stringify(selected)} />
      <label>{tr("Зона обслуживания")}</label>
      <div className="service-area-presets">
        <button type="button" className={type === "selected" ? "active" : ""}
          onClick={() => setType("selected")}>{tr("Выбрать города")}</button>
        <button type="button" className={type === "coast" ? "active" : ""}
          onClick={() => { setType("coast"); setCities([...COASTAL_CITIES]); }}>{tr("Всё побережье")}</button>
        <button type="button" className={type === "country" ? "active" : ""}
          onClick={() => setType("country")}>{tr("Вся Черногория")}</button>
        {allowOnline && (
          <button type="button" className={type === "online" ? "active" : ""}
            onClick={() => setType("online")}>{tr(ONLINE)}</button>
        )}
      </div>
      {type === "selected" && (
        <div className="service-area-cities">
          {options.map((city) => (
            <label key={city}>
              <input type="checkbox" checked={cities.includes(city)}
                onChange={(event) => setCities((current) => event.currentTarget.checked
                  ? [...current, city] : current.length > 1 ? current.filter((item) => item !== city) : current)} />
              <span>{cityName(city, language)}</span>
            </label>
          ))}
        </div>
      )}
      <p className="form-hint">
        {type === "online" ? tr("Услуга на расстоянии. Объявление найдут в любом городе.")
          : type === "country" ? tr("Услуга доступна по всей Черногории.")
          : type === "coast" ? tr("В зону автоматически включены города и населённые пункты побережья.")
          : tr("Можно выбрать несколько городов.")} 
      </p>
    </div>
  );
}
