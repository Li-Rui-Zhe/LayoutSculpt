import catalog from "../../../assets/white-model/furniture.json" with { type: "json" };

export const whiteFurnitureCatalog = catalog;
const byAsset = new Map(
  Object.entries(catalog).flatMap(([key, entry]) =>
    entry.catalog.map((id) => [id, key]),
  ),
);

// 早期九款模板的匹配范围仅用于复核已保存的全景。
const firstTemplates = new Set([
  "sofa",
  "sofa_compact",
  "sofa_modular",
  "sofa_chaise_left",
  "sofa_chaise_right",
  "bed",
  "bed_single",
  "bed_queen",
  "table",
  "table_compact",
  "table_six",
  "table_round",
  "chair",
  "bench",
  "dining_bench",
]);

export const classicShapes = new Set(
  [...firstTemplates].map((id) => byAsset.get(id)),
);

// 兼容早期只记录大类和名称的方案。含糊的方位（如“客厅左侧沙发”）不推断贵妃位。
function inferVariant(item) {
  const name = item.name || "";
  switch (item.kind) {
    case "table":
      if (/椭圆.*桌/.test(name)) return "ovalTable";
      if (/圆餐桌/.test(name)) return "roundTable";
      break;
    case "bookshelf":
      if (/置物架/.test(name)) return "openRack";
      break;
    case "sofa":
      if (/左(?:侧|置)?贵妃|贵妃位?在左/.test(name)) return "chaiseLeft";
      if (/右(?:侧|置)?贵妃|贵妃位?在右/.test(name)) return "chaiseRight";
      if (/日床/.test(name)) return "daybed";
      break;
    case "counter":
      if (/岛台|中岛|半岛/.test(name)) return "island";
      break;
    case "sink":
      if (/厨房.*(?:水槽|洗菜)|水槽地柜|洗菜池/.test(name))
        return "sinkCounter";
      if (item.elevation >= 0.4 && item.height < 0.4 && !/柜/.test(name))
        return "wallBasin";
      break;
    case "desk":
      if (/转角|[Ll]形|[Ll]型/.test(name)) return "cornerDesk";
      if (/梳妆/.test(name)) return "vanity";
      if (/升降/.test(name)) return "standingDesk";
      break;
    case "chair":
      if (/转椅|办公椅/.test(name)) return "officeChair";
      if (/吧椅|高脚椅/.test(name)) return "stool";
      break;
    case "cabinet":
      if (/镜柜/.test(name)) return "mirrorCabinet";
      if (/吊柜/.test(name)) return "wallCabinet";
      if (/抽屉柜|斗柜/.test(name)) return "drawers";
      if (/玩具收纳/.test(name)) return "toyStorage";
      if (/玄关桌/.test(name)) return "entryConsole";
      break;
    case "coffee_table":
      if (/组合圆|大小圆|套几/.test(name)) return "nestedCoffee";
      break;
    case "washing_machine":
      if (/叠放|叠装|洗烘塔/.test(name)) return "laundryTower";
      break;
    case "refrigerator":
      if (/四门|十字对开/.test(name)) return "fourDoorFridge";
      break;
  }
  return null;
}

export function whiteFurnitureKey(item, legacy = false, previous = false) {
  if (!item || item.edit_hidden || item.diy || item.size_reference) return null;
  const pinned = item.asset_id || item.source_asset_id;
  const id = pinned ? item.panorama_asset?.catalog_kind : item.kind;
  if (
    pinned &&
    (!item.asset_id || item.panorama_asset?.snapshot !== item.asset_id)
  )
    return null;
  if (
    !pinned &&
    Object.hasOwn(catalog, item.white_template) &&
    catalog[item.white_template].kind === item.kind
  )
    return item.white_template;
  const key = byAsset.get(id);
  if (
    !key ||
    catalog[key].kind !== item.kind ||
    (legacy && !firstTemplates.has(id))
  )
    return null;
  const name = item.name || "";
  if (!legacy && (id === "counter" || id === "kitchen_island")) {
    // “水槽旁备餐台”描述相邻位置。只有家具本身的用途决定台面构造。
    const use = name.replace(
      /(?:水槽|灶台?)(?:旁边?|侧边?|附近|左侧|右侧)/g,
      "",
    );
    if (/水槽|洗菜|洗涤/.test(use)) return "sinkCounter";
    if (/灶|烹饪/.test(use)) return "hobCounter";
  }
  if (!legacy && !pinned) {
    if (!previous) {
      const variant = inferVariant(item);
      if (variant) return variant;
    }
    if (
      id === "sink" &&
      (/挂盆|壁挂.*盆/.test(name) || item.placement_surface === "wall") &&
      !/柜/.test(name)
    )
      return "wallBasin";
    if (id === "bed") {
      if (/婴儿床/.test(name)) return "crib";
      if (/上下铺|上下床|双层床/.test(name)) return "bunk";
    }
    if (id === "table" && /圆桌|圆形.*桌/.test(name)) return "roundTable";
    if (id === "coffee_table" && /圆盘|圆形|圆茶几/.test(name))
      return "roundCoffee";
    if (id === "cabinet" && /移门|推拉门/.test(name)) return "slidingCabinet";
    if (id === "cabinet" && item.height < 1.2) return "lowCabinet";
  }
  return id === "bed" && item.width < 1.35 ? "bedSingle" : key;
}

// 同一白模轮廓可服务于不同家具。目录中的专用用途优先于通用几何名称。
export const furnitureUseLabels = new Map(
  Object.entries({
    cabinet: "衣物收纳柜",
    wardrobe_three: "衣物收纳柜",
    pantry: "厨房食品高柜",
    bath_tall: "浴室收纳高柜",
    cleaning_cabinet: "家政清洁柜",
    sofa_sleeper: "沙发床",
    sofa_recliner: "可躺沙发",
    armchair_recliner: "单人躺椅",
    balcony_chair: "户外休闲椅",
    balcony_table: "户外茶桌",
    kids_table: "儿童活动桌",
    kids_chair: "儿童椅",
    bed_kids: "儿童床",
    bed_storage: "储物床",
    bench_shoes: "换鞋凳",
    dining_bench: "长餐凳",
    utility_sink: "洗衣盆柜",
    bookcase_low: "儿童绘本柜",
    shelf_kitchen: "厨房置物架",
    office_chair: "办公椅",
    counter_sink: "水槽地柜",
    sideboard: "餐边柜",
  }),
);

// 返回家具目录里的用途编号，供白模提示和 3D 选材共用。具体模板优先于房间推断。
export function furnitureUse(item, roomName = "") {
  const key = whiteFurnitureKey(item);
  if (!key) return;
  const { kind, name = "", room_id, panorama_asset, asset_id } = item;
  if (asset_id && panorama_asset?.snapshot === asset_id)
    return panorama_asset.catalog_kind;
  const room = roomName || room_id || "";
  const context = name + " " + room;
  if (
    kind === "cabinet" &&
    ["wardrobe", "lowCabinet", "slidingCabinet"].includes(key)
  ) {
    if (/食品柜|食品高柜|储粮柜|pantry/i.test(name)) return "pantry";
    if (/家政|清洁|扫具/.test(name)) return "cleaning_cabinet";
    if (/餐边柜/.test(name)) return "sideboard";
    if (/衣柜|衣橱/.test(name)) return;
    if (/浴室|卫生间|卫浴/.test(name) && key === "wardrobe") return "bath_tall";
    if (/厨房|橱柜/.test(name) && key === "wardrobe") return "pantry";
    if (key === "lowCabinet") return;
    if (/浴室|卫生间|卫浴|bath|toilet/i.test(room)) return "bath_tall";
    if (/厨房|橱柜|kitchen/i.test(room)) return "pantry";
    if (/洗衣|家政|阳台|露台|laundry|balcony|terrace/i.test(context))
      return "cleaning_cabinet";
  }
  if (key === "sofa" && /沙发床|sleeper|sofa bed/i.test(name))
    return "sofa_sleeper";
  if (kind === "sofa" && /功能沙发|电动沙发|可躺沙发/.test(name))
    return "sofa_recliner";
  if (kind === "armchair" && /躺椅|电动单椅/.test(name))
    return "armchair_recliner";
  if (key === "bedDouble" && /储物床|高箱床|收纳床/.test(name))
    return "bed_storage";
  if (key === "bedSingle" && /儿童|kids/i.test(context)) return "bed_kids";
  if (kind === "bench" && name.includes("换鞋")) return "bench_shoes";
  if (kind === "table" && /儿童.*桌/.test(name)) return "kids_table";
  if (kind === "table" && /户外|阳台|露台|terrace|balcony/i.test(context))
    return "balcony_table";
  if (kind === "chair" && /儿童椅/.test(name)) return "kids_chair";
  if (kind === "chair" && key === "chair") {
    if (/工作椅|书桌椅|书椅|学习椅|电脑椅|办公椅/.test(name))
      return "office_chair";
    if (/书房|办公室|study|office/i.test(room) && !name.includes("餐椅"))
      return "office_chair";
  }
  if (key === "sinkCounter") return "counter_sink";
  if (key === "basin") {
    if (/洗衣盆|洗衣池|洗衣房|家政|阳台|laundry|balcony/i.test(context))
      return "utility_sink";
    if (/厨房|洗菜|kitchen/i.test(context)) return "counter_sink";
    return "sink";
  }
}

// 房间别名（如“干区”）可以借助结构化用途消歧。
const roomLabels = {
  living: "客厅",
  dining: "餐厅",
  kitchen: "厨房",
  bathroom: "卫浴",
  balcony: "阳台",
  bedroom: "卧室",
  study: "书房",
  hall: "玄关",
};

export function furnitureRoom(room) {
  return [room?.name, roomLabels[room?.kind]].filter(Boolean).join(" ");
}

export function isClothesCabinet(name, room) {
  return /衣柜|衣橱|衣物收纳|卧室|主卧|次卧|衣帽|bedroom|closet/i.test(
    name + " " + room,
  );
}

// 自动试配和手动换款共用目录。用途不明时仅允许用户自己选择高柜。
export function templateStyles(item, context, manual = false) {
  const key = item.white_template;
  if (!Object.hasOwn(catalog, key) || catalog[key].kind !== item.kind)
    return [];
  const ids = catalog[key].catalog;
  const use = furnitureUse(item, context);
  if (use && ids.includes(use)) return [use];
  if (use && !manual) return [];
  if (key === "wardrobe") {
    if (isClothesCabinet(item.name, context))
      return ["cabinet", "wardrobe_three"];
    if (!manual) return [];
  }
  if (manual) return ids;
  return ids.filter((id) => {
    if (/^(kids_|bed_kids)/.test(id)) return /儿童房|kids/i.test(context);
    if (id.startsWith("balcony_"))
      return /阳台|露台|户外|balcony|terrace/i.test(context);
    return ![
      "sofa_sleeper",
      "sofa_recliner",
      "armchair_recliner",
      "bed_storage",
    ].includes(id);
  });
}
