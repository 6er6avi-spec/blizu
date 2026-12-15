// Проверка: в коде интерфейса нет вызовов, которые ломаются во встроенных браузерах
// (WebView в приложениях, Telegram Mini App). Запуск: npm run check:webview
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// [шаблон, почему нельзя и чем заменить]
const RULES = [
  [/\b(?:window\.)?(alert|confirm|prompt)\s*\(/, "системные окна блокируются в WebView и Telegram — используйте Modal или toast"],
  [/\bwindow\.open\s*\(/, "всплывающие окна блокируются — используйте обычную ссылку <a href>"],
  [/\bNotification\b\s*(\(|\.requestPermission)/, "уведомлений браузера нет в WebView — показывайте уведомления внутри приложения"],
  [/\bnavigator\.(vibrate|share|clipboard|geolocation)\b/, "API может отсутствовать — нужна проверка поддержки и запасной вариант (добавьте в ALLOWED с объяснением)"],
  [/\b(requestFullscreen|webkitRequestFullscreen)\s*\(/, "полноэкранный режим недоступен в WebView"],
  [/\b(onbeforeunload|["']beforeunload["'])/, "в WebView окно закрывается без этого события"],
  [/\bdocument\.cookie\b/, "cookie во встроенных браузерах ненадёжны — сессией управляет сервер"],
];
// Разрешённые исключения: "файл:номер строки" — только с объяснением в коде рядом.
const ALLOWED = new Set([]);

const isComment = /^\s*(\/\/|\/\*|\*)/;
const problems = [];
function walk(target) {
  if (statSync(target).isDirectory()) {
    for (const name of readdirSync(target)) walk(join(target, name));
    return;
  }
  if (!/\.(tsx?|jsx?)$/.test(target)) return;
  readFileSync(target, "utf8").split("\n").forEach((line, index) => {
    if (isComment.test(line) || line.includes("// webview-safe:")) return;
    const place = `${target.replaceAll("\\", "/")}:${index + 1}`;
    if (ALLOWED.has(place)) return;
    for (const [pattern, reason] of RULES)
      if (pattern.test(line)) problems.push(`${place}  ${reason}\n    ${line.trim()}`);
  });
}
walk("src");

if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`\n✗ webview: найдено проблем: ${problems.length}`);
  process.exit(1);
}
console.log("✓ webview: опасных для WebView вызовов в src нет");
