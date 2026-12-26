import { memo, type ReactNode } from "react";
import { common, createLowlight } from "lowlight";
import type { RootContent } from "hast";

const syntax = createLowlight(common);

function spans(nodes: RootContent[]): ReactNode {
  return nodes.map((node, index) => {
    if (node.type === "text") return node.value;
    if (node.type !== "element") return null;
    const classes = node.properties.className;
    return <span key={index} className={Array.isArray(classes) ? classes.join(" ") : undefined}>{spans(node.children)}</span>;
  });
}

export default memo(function Syntax({ name, text }: { name: string; text: string }) {
  try {
    if (syntax.registered(name)) return spans(syntax.highlight(name, text).children);
  } catch { /* Keep the code readable if a grammar cannot parse it. */ }
  return text;
});
