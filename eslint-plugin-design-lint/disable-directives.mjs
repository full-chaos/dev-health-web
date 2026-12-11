const DIRECTIVE_RE =
    /\/\/\s*eslint-disable(?:-next-line|-line)?(?![\w-])([^\n]*)|\/\*\s*eslint-disable(?:-next-line|-line)?(?![\w-])([\s\S]*?)\*\//gu;

// Native eslint-disable directives that name a design-lint rule, or name no rule, would hide the
// design-lint rules with no reason and no stale check. The only exception form is
// `design-lint-disable-next-line <rule> -- reason`.
export function findForbiddenDisables(text) {
    const hits = [];
    for (const match of text.matchAll(DIRECTIVE_RE)) {
        const list = (match[1] ?? match[2]).split(/\s--\s/u)[0];
        const names = list
            .split(",")
            .map((name) => name.trim())
            .filter(Boolean);
        if (names.length > 0 && !names.some((name) => name.startsWith("design-lint/"))) continue;
        hits.push({
            line: text.slice(0, match.index).split("\n").length,
            text: match[0].trim().slice(0, 100),
        });
    }
    return hits;
}
