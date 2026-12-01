import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

/** Property name of an object-literal member, or null when it is computed or a spread. */
function propertyName(member: ESTree.ObjectPropertyKind): string | null {
  if (member.type !== "Property" || member.computed) return null;
  if (member.key.type === "Identifier") return member.key.name;
  if (member.key.type === "Literal" && typeof member.key.value === "string") return member.key.value;
  return null;
}

/** Reject clipped `screenshot()` calls that leave Puppeteer's default `captureBeyondViewport: true` in place. */
export const noClippedScreenshotBeyondViewportRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Require captureBeyondViewport: false on clipped screenshots, because the default fires document.fonts events that repaint every capture source.",
    },
    messages: {
      repaints:
        "A clipped screenshot repaints every capture source (docs/platform.md #38). Pass `captureBeyondViewport: false` beside `clip`.",
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== "MemberExpression" || callee.computed) return;
        if (callee.property.type !== "Identifier" || callee.property.name !== "screenshot") return;
        const options = node.arguments[0];
        if (!options || options.type !== "ObjectExpression") return;

        const hasClip = options.properties.some((member) => propertyName(member) === "clip");
        if (!hasClip) return;

        const staysInViewport = options.properties.some((member) => {
          if (propertyName(member) !== "captureBeyondViewport") return false;
          return (
            member.type === "Property" &&
            member.value.type === "Literal" &&
            member.value.value === false
          );
        });
        if (!staysInViewport) context.report({ node, messageId: "repaints" });
      },
    };
  },
});
