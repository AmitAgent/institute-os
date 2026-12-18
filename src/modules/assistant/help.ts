import { readFileSync } from "node:fs";
import path from "node:path";
import type { AnswerLanguage } from "./prompt";
import type { HelpTopic } from "./screens";

/**
 * Help articles (Phase 52, ADR-0060), written by people in `help/<topic>.<hi|en>.md` and read as they are: the model
 * only names a topic, so an article is never made up. Format: `# Title`, `## Section` headings, numbered steps,
 * `- ` bullets, and `- [[screen-key]]` lines for links (turned into links only for screens the person may open).
 */
export type HelpArticle = {
  topic: HelpTopic;
  title: string;
  sections: { heading: string; lines: string[] }[];
  links: string[];
};

export const HELP_DIR = path.join(
  process.cwd(),
  "src",
  "modules",
  "assistant",
  "help",
);

const cache = new Map<string, HelpArticle>();

export function parseHelp(topic: HelpTopic, text: string): HelpArticle {
  const article: HelpArticle = { topic, title: "", sections: [], links: [] };
  let current: { heading: string; lines: string[] } | null = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("# ")) article.title = line.slice(2).trim();
    else if (line.startsWith("## ")) {
      current = { heading: line.slice(3).trim(), lines: [] };
      article.sections.push(current);
    } else {
      const link = /^- \[\[([a-z0-9-]+)\]\]$/.exec(line);
      if (link) article.links.push(link[1]!);
      else current?.lines.push(line);
    }
  }
  article.sections = article.sections.filter((s) => s.lines.length > 0);
  return article;
}

export function readHelp(
  topic: HelpTopic,
  language: AnswerLanguage,
): HelpArticle | null {
  const key = `${topic}.${language}`;
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    const article = parseHelp(
      topic,
      readFileSync(path.join(HELP_DIR, `${key}.md`), "utf8"),
    );
    cache.set(key, article);
    return article;
  } catch {
    return null;
  }
}
