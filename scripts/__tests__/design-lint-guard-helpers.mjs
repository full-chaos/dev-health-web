import { ESLint } from "eslint";

// Runs the repo's own ESLint config with inline config off, so no native eslint comment can hide
// a design-lint report, and only the design-lint/* rules that the config enables.
export function createGuardEslint(root) {
    return new ESLint({
        cwd: root,
        allowInlineConfig: false,
        ruleFilter: ({ ruleId }) => ruleId.startsWith("design-lint/"),
    });
}

// inputs: { filePath } to lint the file on disk, { filePath, text } to lint a planted text.
export async function lintForDesignHits(eslint, inputs) {
    const hits = [];
    const collect = (results) => {
        for (const result of results) {
            for (const message of result.messages) {
                if (!message.fatal && !message.ruleId?.startsWith("design-lint/")) continue;
                hits.push({
                    file: result.filePath,
                    line: message.line,
                    ruleId: message.ruleId ?? "fatal",
                    message: message.message,
                });
            }
        }
    };
    const paths = inputs.filter((input) => input.text === undefined).map((i) => i.filePath);
    if (paths.length > 0) collect(await eslint.lintFiles(paths));
    for (const { filePath, text } of inputs.filter((input) => input.text !== undefined)) {
        collect(await eslint.lintText(text, { filePath }));
    }
    return hits;
}
