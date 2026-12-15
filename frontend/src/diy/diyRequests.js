export const labels = {
  queued: "排队中",
  running: "AI 设计中",
  ready: "可使用",
  failed: "生成失败",
  cancelled: "已取消",
};
export const json = (body) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
export function modificationInstructions(part, preserveSize) {
  const scope = part
    ? `\n只修改部件 ${part.id}（${part.name}），其余部件的尺寸、位置与材质必须保持不变。`
    : "";
  return scope + (preserveSize ? "\n保持家具整体宽深高不变。" : "");
}

// 重试时由当前选项重新生成约束，避免沿用旧部件或重复追加尺寸要求。
export function requestDescription(request) {
  const prompt = request?.prompt || "";
  if (!request?.base) return prompt;
  const target = request.base.parts.find(
    (p) => p.id === request.target_part_id,
  );
  const suffix = modificationInstructions(target, request.preserve_dimensions);
  if (suffix && prompt.endsWith(suffix)) return prompt.slice(0, -suffix.length);
  return prompt;
}
