import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../src/ui-translations.ts", import.meta.url), "utf8");
const match = source.match(/const translated = `([\s\S]*?)`;/);
if (!match) throw new Error("Could not find the UI translation catalog.");

const seen = new Set();
const rows = match[1].split("\n").filter(Boolean);
for (const [index, row] of rows.entries()) {
  const columns = row.split("|");
  if (columns.length !== 3 || columns.some((value) => !value.trim())) {
    throw new Error(`Invalid translation row ${index + 1}: expected Russian, English and Montenegrin text.`);
  }
  const [key] = columns;
  if (seen.has(key)) throw new Error(`Duplicate translation key: ${key}`);
  seen.add(key);
}

const required = [
  "Этот email уже зарегистрирован. Войдите по паролю или по коду из письма, затем привяжите Google в профиле.",
  "Забыли пароль?",
  "Изменить пароль",
  "Новый пароль",
  "Сохранить новый пароль",
  "Сохраняем…",
  "Пароль обновлён.",
];
for (const key of required) {
  if (!seen.has(key)) throw new Error(`Missing required translation: ${key}`);
}

console.log(`i18n OK: ${rows.length} translated strings (ru/en/me).`);
