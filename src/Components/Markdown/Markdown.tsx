import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import * as api from "@/lib/api";

const components = {
  a: ({ href, children }: { href?: string; children?: ReactNode }) => (
    <button type="button" className="font-medium text-accent" onClick={() => href && void api.openExternal(href)}>
      {children}
    </button>
  ),
};

// GitHub release notes embed screenshots as raw <img> tags, which react-markdown drops; rewrite them as markdown images.
const htmlImages = (md: string) =>
  md.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = /\bsrc="([^"]+)"/i.exec(tag)?.[1];
    const alt = /\balt="([^"]*)"/i.exec(tag)?.[1] ?? "";
    return src ? `![${alt}](${src})` : "";
  });

function Markdown({ children }: { children: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown components={components}>{htmlImages(children)}</ReactMarkdown>
    </div>
  );
}

export default Markdown;
