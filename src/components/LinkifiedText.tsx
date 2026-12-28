import type { ReactNode } from "react";

const URL_PATTERN = /https:\/\/[^\s<>"']+/gi;
const TRAILING_PUNCTUATION = /[.,!?;:]+$/;

function splitUrl(candidate: string) {
  const match = candidate.match(TRAILING_PUNCTUATION);
  const punctuation = match?.[0] ?? "";
  const value = punctuation ? candidate.slice(0, -punctuation.length) : candidate;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || !parsed.hostname) return null;
    return { href: parsed.href, punctuation };
  } catch {
    return null;
  }
}

export function LinkifiedText({
  children,
  className,
}: {
  children: string;
  className?: string;
}) {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  URL_PATTERN.lastIndex = 0;
  while ((match = URL_PATTERN.exec(children)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    const safe = splitUrl(match[0]);
    if (!safe) continue;

    if (start > lastIndex) nodes.push(children.slice(lastIndex, start));
    nodes.push(
      <a
        key={start}
        href={safe.href}
        target="_blank"
        rel="noopener noreferrer"
        style={{ color: "var(--link, #1769aa)", textDecoration: "underline", textUnderlineOffset: "0.15em", overflowWrap: "anywhere", wordBreak: "break-word" }}
      >
        {safe.href}
      </a>,
    );
    if (safe.punctuation) nodes.push(safe.punctuation);
    lastIndex = end;
  }

  if (lastIndex < children.length) nodes.push(children.slice(lastIndex));
  return (
    <p className={[
      "linkified-text",
      className,
    ].filter(Boolean).join(" ")} style={{ overflowWrap: "anywhere", wordBreak: "break-word", whiteSpace: "pre-wrap" }}>
      {nodes}
    </p>
  );
}
