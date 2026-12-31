// 漫游会替换网格和材质，须在替换前记录原模型拥有的资源。共享资源只释放一次。
export function modelResources(root) {
  const resources = new Set();
  root?.traverse((node) => {
    if (node.isLight && node.shadow) resources.add(node.shadow);
    if (node.geometry) resources.add(node.geometry);
    const materials = Array.isArray(node.material)
      ? node.material
      : [node.material];
    for (const material of materials) {
      if (!material || resources.has(material)) continue;
      resources.add(material);
      for (const value of Object.values(material))
        if (value?.isTexture) resources.add(value);
    }
  });
  return () => {
    for (const resource of resources) resource.dispose();
    resources.clear();
  };
}

export function disposeModel(root) {
  modelResources(root)();
}
