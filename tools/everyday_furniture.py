"""常用家庭家具，宽深高以米计，活动件使用目录注明的固定姿态。"""

import math
from itertools import pairwise

import numpy as np
import trimesh

from tools.furniture_refinement import bed, soft

SPECS = [
    (
        "sofa_recliner",
        "高靠背三人功能沙发",
        "sofa",
        "living",
        "sofa",
        "reclining_closed",
        (2.28, 1.01, 1.02),
        "recliner",
        "cream",
    ),
    (
        "armchair_recliner",
        "单人休闲躺椅",
        "armchair",
        "living",
        "loungeChair",
        "recliner_closed",
        (0.88, 0.98, 1.04),
        "recliner",
        "sage",
    ),
    (
        "sofa_sleeper",
        "三人抽拉沙发床",
        "sofa",
        "living",
        "sofa",
        "sleeper_closed",
        (2.25, 1.05, 0.83),
        "sleeper",
        "linen",
    ),
    (
        "bed_storage",
        "四抽储物双人床",
        "bed",
        "bedroom",
        "bed",
        "drawer_storage",
        (1.6, 2.13, 1.04),
        "storage",
        "cream",
    ),
    (
        "bed_spindle",
        "实木栅栏双人床",
        "bed",
        "bedroom",
        "bed",
        "spindle_headboard",
        (1.88, 2.16, 1.0),
        "spindle",
        "oak",
    ),
    (
        "dresser_wide",
        "胡桃木横向六斗柜",
        "cabinet",
        "bedroom",
        "chest",
        "six_drawers",
        (1.6, 0.45, 0.76),
        "dresser",
        "walnut",
    ),
    (
        "table_gateleg",
        "双翼折叠餐桌",
        "table",
        "dining",
        "diningTable",
        "gateleg_half",
        (0.89, 0.80, 0.74),
        "gateleg",
        "oak",
    ),
    (
        "table_oval",
        "双柱椭圆餐桌",
        "table",
        "dining",
        "diningTable",
        "oval_six",
        (1.8, 0.9, 0.76),
        "oval",
        "walnut",
    ),
    (
        "chair_windsor",
        "原木温莎餐椅",
        "chair",
        "dining",
        "diningChair",
        "windsor_back",
        (0.46, 0.50, 0.84),
        "windsor",
        "oak",
    ),
    (
        "shoe_flip",
        "超薄翻斗鞋柜",
        "shoe_cabinet",
        "entry",
        "shoeCabinet",
        "four_tilt_bins",
        (1.07, 0.22, 1.01),
        "flip",
        "cream",
    ),
    (
        "bench_shoes",
        "双层鞋架换鞋凳",
        "bench",
        "entry",
        "shoeBench",
        "cushioned_rack",
        (0.85, 0.34, 0.46),
        "shoe_bench",
        "oak",
    ),
    (
        "bookshelf_cube",
        "八格开放收纳架",
        "bookshelf",
        "study",
        "shelvingUnit",
        "horizontal_cubes",
        (1.47, 0.39, 0.77),
        "cube",
        "cream",
    ),
    (
        "desk_drawers",
        "抽屉柜一体电脑桌",
        "desk",
        "study",
        "desk",
        "compact_drawers",
        (1.05, 0.5, 0.74),
        "drawer_desk",
        "cream",
    ),
    (
        "tv_console_compact",
        "小户型格栅电视柜",
        "tv_console",
        "living",
        "tvConsole",
        "compact_slatted",
        (1.08, 0.4, 0.48),
        "slatted",
        "walnut",
    ),
    (
        "counter_sink",
        "单槽沥水厨房地柜",
        "counter",
        "kitchen",
        "kitchenCabinet",
        "undermount_sink",
        (1.8, 0.65, 1.2),
        "wet_counter",
        "oak",
    ),
    (
        "counter_hob",
        "嵌入双灶厨房地柜",
        "counter",
        "kitchen",
        "kitchenCabinet",
        "double_burner",
        (0.9, 0.6, 0.9),
        "hob",
        "charcoal",
    ),
    (
        "shelf_kitchen",
        "五层厨房置物架",
        "bookshelf",
        "kitchen",
        "shelf",
        "wood_metal_shelf",
        (0.8, 0.4, 1.6),
        "rack_shelf",
        "charcoal",
    ),
    (
        "nightstand_open",
        "单抽开放床头柜",
        "nightstand",
        "bedroom",
        "nightstand",
        "open_single_drawer",
        (0.45, 0.38, 0.5),
        "open_night",
        "walnut",
    ),
]

# 短名称同时供素材搜索和点名选型使用。
ALIASES = {
    "sofa_recliner": ["reclining_sofa", "power_sofa"],
    "armchair_recliner": ["single_sofa", "recliner", "lounge_seat"],
    "sofa_sleeper": ["sofa_bed", "convertible_sofa"],
    "bed_storage": ["storage_bed", "bed_with_storage", "high_storage_bed"],
    "bed_spindle": ["solid_wood_bed", "spindle_bed"],
    "dresser_wide": ["wide_dresser", "end_of_bed"],
    "table_gateleg": ["folding_dining", "folding_table"],
    "table_oval": ["oval_table", "stone_table"],
    "chair_windsor": ["windsor_chair"],
    "shoe_flip": ["slim_shoe_cabinet", "tilt_out_shoes"],
    "bench_shoes": ["shoe_bench", "shoe_rack"],
    "bookshelf_cube": ["cube_shelf", "eight_cubes"],
    "desk_drawers": ["computer_desk", "drawer_desk"],
    "tv_console_compact": ["short_tv_console", "small_tv_console"],
    "counter_sink": ["sink_cabinet", "kitchen_sink", "sink_base"],
    "counter_hob": ["cooktop", "twin_hob", "stove_cabinet"],
    "shelf_kitchen": ["kitchen_shelf", "microwave_rack"],
    "nightstand_open": ["open_nightstand"],
}


def recliner(m, w, d, h, role):
    count = 1 if w < 1 else 3
    span = (w - 0.31) / count
    m.plate("内收底盘", [0, 0.05, -0.015], [w - 0.18, 0.1, d - 0.26], "dark", 0.09)
    m.box("承重底座", [0, 0.19, -0.035], [w - 0.12, 0.22, d - 0.18], role, 0.075)
    for i in range(count):
        x = span * (i - (count - 1) / 2)
        soft(
            m,
            "收起腿托",
            [x, 0.207, d / 2 - 0.085],
            [span - 0.009, 0.26, 0.155],
            role,
            0.34,
        )
        soft(
            m,
            "分体坐包",
            [x, 0.376, 0.108],
            [span - 0.006, 0.215, d - 0.235],
            role,
            0.33,
        )
        soft(
            m,
            "后倾靠背",
            [x, 0.598, -0.324],
            [span - 0.006, 0.65, 0.265],
            role,
            0.36,
            -0.18,
        )
        soft(
            m,
            "腰部支撑",
            [x, 0.57, -0.165],
            [span - 0.03, 0.232, 0.17],
            role,
            0.54,
            -0.14,
        )
        soft(
            m,
            "独立头枕",
            [x, h - 0.128, -0.323],
            [span - 0.012, 0.256, 0.315],
            role,
            0.48,
            -0.17,
        )
    for side in (-1, 1):
        x = side * (w / 2 - 0.085)
        m.box("侧围扶手", [x, 0.312, 0], [0.156, 0.484, d - 0.11], role, 0.07)
        soft(m, "扶手软垫", [x, 0.566, 0], [0.195, 0.166, d - 0.08], role, 0.51)
        m.rod(
            "侧面按键座",
            [x + side * 0.07, 0.43, 0.21],
            [x + side * 0.082, 0.43, 0.21],
            0.035,
            "charcoal",
        )
        for z in (0.196, 0.224):
            m.rod(
                "调节按键",
                [x + side * 0.081, 0.43, z],
                [x + side * 0.085, 0.43, z],
                0.011,
                "steel",
            )


def sleeper(m, w, d, h, role):
    m.legs(w, d, 0.095, "dark", inset=0.09)
    m.box("沙发床底座", [0, 0.198, -0.05], [w - 0.06, 0.24, d - 0.13], role, 0.035)
    m.box("床架背板", [0, 0.414, -d / 2 + 0.07], [w - 0.1, 0.668, 0.14], role, 0.046)
    m.box("抽拉前面板", [0, 0.19, d / 2 - 0.075], [w - 0.227, 0.23, 0.115], role, 0.026)
    for x in [-w / 2 + 0.055, w / 2 - 0.055]:
        m.box("窄扶手", [x, 0.365, 0], [0.11, 0.563, d], role, 0.038)
    soft(m, "连续床垫", [0, 0.39, 0.074], [w - 0.216, 0.176, d - 0.144], role, 0.22)
    for x in [-0.665, 0, 0.665]:
        soft(
            m,
            "可拆靠包",
            [x, h - 0.185, -0.248],
            [0.669, 0.37, 0.25],
            role,
            0.42,
            -0.20,
        )
    for x in [-0.57, 0.57]:
        m.box("拉带", [x, 0.28, d / 2 - 0.012], [0.044, 0.118, 0.012], "walnut", 0.005)


def drawer(m, x, y, front, width, height, role):
    m.box(
        "分缝抽面",
        [x, y, front - 0.01],
        [width - 0.006, height - 0.006, 0.02],
        role,
        0.005,
    )
    m.bar_pull("黄铜拉手", x, y + height * 0.18, front, min(width * 0.42, 0.19), 0.015)


def storage_case(m, w, d, h, shape, role):
    flip = shape == "flip"
    rows = 2 if flip else 3
    base = 0.145 if flip else 0.095
    finish = "paint" if flip else role
    for x in [-w / 2 + 0.045, w / 2 - 0.045]:
        for z in [-d / 2 + 0.04, d / 2 - 0.072]:
            m.box("柜脚", [x, base / 2, z], [0.046, base, 0.046], finish, 0.006)
    m.box(
        "柜体",
        [0, (h + base) / 2, -0.025],
        [w - 0.022, h - base, d - 0.05],
        finish,
        0.007,
    )
    m.plate(
        "外挑顶板",
        [0, h - 0.015, -0.012],
        [w, 0.03, d - 0.024],
        "oak" if flip else role,
        0.019,
    )
    height = (h - base - 0.04) / rows
    for x in [-w / 4, w / 4]:
        for i in range(rows):
            drawer(
                m,
                x,
                base + (i + 0.5) * height,
                d / 2 - 0.03,
                w / 2 - 0.015,
                height,
                finish,
            )


def gateleg(m, w, d, h, role):
    x = -0.29
    m.plate("中央桌板", [x, h - 0.016, 0], [0.254, 0.032, d], role, 0.015)
    m.plate("展开侧板", [0.142, h - 0.016, 0], [0.604, 0.032, d], role, 0.028)
    m.box("垂下的侧板", [-w / 2 + 0.014, h - 0.344, 0], [0.028, 0.61, d], role, 0.009)
    m.box(
        "中央抽柜", [x, (h - 0.032) / 2, 0], [0.206, h - 0.032, d - 0.13], role, 0.009
    )
    for y in (0.18, 0.37, 0.56):
        drawer(m, x, y, d / 2 - 0.045, 0.202, 0.188, role)
    for hinge_x in [x - 0.127, x + 0.127]:
        for z in [-0.22, 0.22]:
            m.rod(
                "铰链",
                [hinge_x, h - 0.035, z - 0.03],
                [hinge_x, h - 0.035, z + 0.03],
                0.010,
                "steel",
            )
    for x_leg in [-0.155, 0.334]:
        m.box("活动支腿", [x_leg, 0.355, 0], [0.05, 0.71, 0.05], role, 0.005)
    for y in [0.12, h - 0.067]:
        m.box("展开支撑框", [0.09, y, 0], [0.49, 0.07, 0.044], role, 0.004)


def oval(m, w, d, h, role):
    m.plate("岩板椭圆台面", [0, h - 0.017, 0], [w, 0.034, d], "stone", d / 2 - 0.001)
    m.plate("内收衬板", [0, h - 0.046, 0], [w - 0.11, 0.025, d - 0.11], role, 0.39)
    for x in [-0.43, 0.43]:
        m.disk("柱脚底盘", [x, 0.015, 0], 0.235, 0.03, "brass")
        m.disk("承重柱", [x, 0.366, 0], 0.158, 0.68, role)
        for a in np.linspace(0, math.tau, 32, endpoint=False):
            m.disk(
                "半圆木饰条",
                [x + 0.156 * math.cos(a), 0.365, 0.156 * math.sin(a)],
                0.014,
                0.674,
                role,
            )


def windsor(m, w, d, h, role):
    m.plate("圆角实木椅面", [0, 0.443, 0.024], [w, 0.038, d - 0.052], role, 0.136)
    for side in [-1, 1]:
        for z in [-0.17, 0.21]:
            m.rod(
                "外撇椅腿",
                [side * 0.19, 0, z],
                [side * 0.145, 0.435, z * 0.69],
                0.021,
                role,
            )
        m.rod(
            "侧拉撑",
            [side * 0.17, 0.19, -0.148],
            [side * 0.17, 0.19, 0.184],
            0.014,
            role,
        )
    m.rod("横向拉撑", [-0.17, 0.19, 0], [0.17, 0.19, 0], 0.013, role)
    # 圆弧形靠背横梁沿椅座后缘弯曲。
    rail = trimesh.creation.box([w, 0.075, 0.035])
    rail = trimesh.remesh.subdivide_to_size(rail.vertices, rail.faces, max_edge=0.026)
    rail = trimesh.Trimesh(*rail)
    xx = rail.vertices[:, 0]
    rail.vertices[:, 2] += -0.233 + 1.52 * xx**2
    rail.vertices[:, 1] += h - 0.038 - 0.32 * xx**2
    m.add("弧形靠背横梁", rail, role)
    for x in np.linspace(-0.188, 0.188, 7):
        m.rod(
            "圆榫靠背杆",
            [x * 0.84, 0.448, -0.143 + 0.98 * x * x],
            [x, 0.798, -0.233 + 1.52 * x * x],
            0.013 if abs(x) > 0.18 else 0.009,
            role,
        )


def shoe_bench(m, w, d, h, role):
    for x in [-w / 2 + 0.025, w / 2 - 0.025]:
        for z in [-d / 2 + 0.025, d / 2 - 0.025]:
            m.box("方木脚", [x, 0.186, z], [0.046, 0.372, 0.046], role, 0.006)
        for y in [0.055, 0.21]:
            m.box("侧撑", [x, y, 0], [0.041, 0.032, d - 0.045], role, 0.005)
    for y in [0.078, 0.232]:
        for z in np.linspace(-0.103, 0.103, 6):
            m.box("通风木条", [0, y, z], [w - 0.029, 0.017, 0.031], role, 0.004)
    m.plate("坐板", [0, 0.37, 0], [w, 0.035, d], role, 0.026)
    soft(m, "可拆坐垫", [0, h - 0.039, 0], [w - 0.019, 0.078, d - 0.018], "linen", 0.28)


def cube(m, w, d, h, role):
    for y in [0.018, h / 2, h - 0.018]:
        m.box("横板", [0, y, 0], [w, 0.036 if y != h / 2 else 0.018, d], "paint", 0.003)
    for i in range(5):
        x = (i - 2) * 0.358
        for y in [0.206, h - 0.206]:
            m.box(
                "竖板",
                [x, y, 0],
                [0.038 if i in (0, 4) else 0.018, 0.341, d],
                "paint",
                0.003,
            )
    for x, y, tone in [
        (-0.537, 0.194, "linen"),
        (0.179, 0.194, "sage"),
        (0.537, 0.552, "linen"),
    ]:
        m.box("布艺收纳盒", [x, y, 0.012], [0.324, 0.316, 0.354], tone, 0.012)
        m.box("内嵌提手", [x, y + 0.07, 0.189], [0.091, 0.024, 0.008], "walnut", 0.004)


def drawer_desk(m, w, d, h, role):
    m.plate("工作台面", [0, h - 0.016, 0], [w, 0.032, d], "oak", 0.018)
    m.disk("穿线盖", [0.32, h, -0.163], 0.037, 0.004, "charcoal")
    m.box("理线背板", [0, h - 0.119, -0.215], [w - 0.04, 0.181, 0.033], "paint", 0.006)
    for z in [-0.215, 0.215]:
        m.box("钢制桌腿", [-0.5, 0.355, z], [0.035, 0.71, 0.035], "paint", 0.004)
    m.box("桌腿横撑", [-0.5, 0.018, 0], [0.035, 0.036, 0.44], "paint", 0.005)
    m.box("抽柜", [0.359, 0.354, -0.027], [0.312, 0.708, 0.44], "paint", 0.007)
    for y in [0.16, 0.374, 0.588]:
        drawer(m, 0.359, y, 0.213, 0.303, 0.213, "paint")
    m.box(
        "桌下文具抽屉", [-0.142, 0.656, -0.006], [0.677, 0.096, 0.446], "paint", 0.006
    )
    m.bar_pull("抽屉把手", -0.142, 0.661, 0.217)


def wet_counter(m, w, d, h, role):
    # 台面高度 0.90 米，目录高度包含鹅颈龙头。水槽留出实体空腔。
    m.box("内缩踢脚", [0, 0.05, -0.023], [w - 0.11, 0.10, d - 0.09], "charcoal", 0.006)
    m.box("底箱", [0, 0.384, -0.025], [w - 0.01, 0.57, d - 0.05], role, 0.006)
    for i in range(3):
        x = (i - 1) * w / 3
        drawer(m, x, 0.48, d / 2 - 0.031, w / 3, 0.756, role)
    for x in [-w / 2 + 0.016, w / 2 - 0.016]:
        m.box("侧封板", [x, 0.755, -0.025], [0.026, 0.215, d - 0.05], role, 0.005)
    m.box("上背板", [0, 0.755, -d / 2 + 0.012], [w, 0.215, 0.024], role, 0.004)
    x0, x1, z0, z1 = -0.48, 0.16, -0.15, 0.23
    for a, b, c, e in [
        (-w / 2, x0, -d / 2, d / 2),
        (x1, w / 2, -d / 2, d / 2),
        (x0, x1, -d / 2, z0),
        (x0, x1, z1, d / 2),
    ]:
        m.box(
            "石英石台面",
            [(a + b) / 2, 0.88, (c + e) / 2],
            [b - a, 0.04, e - c],
            "stone",
            0,
        )
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    m.plate("台下盆底", [cx, 0.704, cz], [0.66, 0.018, 0.40], "steel", 0.012)
    for x in [x0 - 0.005, x1 + 0.005]:
        m.box("槽侧壁", [x, 0.78, cz], [0.012, 0.165, 0.40], "steel", 0.003)
    for z in [z0 - 0.005, z1 + 0.005]:
        m.box("槽壁", [cx, 0.78, z], [0.647, 0.165, 0.012], "steel", 0.003)
    m.disk("下水器", [cx, 0.713, cz], 0.052, 0.007, "charcoal")
    m.disk("滤网", [cx, 0.717, cz], 0.035, 0.005, "steel")
    for x in np.linspace(0.225, 0.48, 7):
        m.rod("沥水槽", [x, 0.898, z0], [x, 0.898, z1], 0.004, "steel")
    m.disk("龙头底座", [cx, 0.915, -0.221], 0.039, 0.034, "steel")
    m.rod("龙头立柱", [cx, 0.92, -0.221], [cx, 1.087, -0.221], 0.018, "steel")
    angles = np.linspace(0, math.pi, 17)
    curve = [
        [cx, 1.087 + 0.095 * math.sin(a), -0.126 - 0.095 * math.cos(a)] for a in angles
    ]
    for start, end in pairwise(curve):
        m.rod("鹅颈弯管", start, end, 0.018, "steel")
    m.disk("起泡器", [cx, 1.067, -0.031], 0.021, 0.044, "charcoal")


def hob(m, w, d, h, role):
    m.box("内收踢脚", [0, 0.048, -0.024], [w - 0.08, 0.096, d - 0.094], "dark", 0.006)
    m.box("地柜", [0, 0.46, -0.026], [w - 0.008, 0.73, d - 0.052], role, 0.006)
    for y in [0.22, 0.46, 0.70]:
        drawer(m, 0, y, d / 2 - 0.032, w - 0.014, 0.24, role)
    m.plate("石面台板", [0, 0.84, 0], [w, 0.04, d], "stone", 0.025)
    m.plate("黑晶灶面", [0, 0.865, 0], [w - 0.14, 0.012, d - 0.17], "dark", 0.026)
    for x in [-0.201, 0.201]:
        m.disk("炉头", [x, 0.88, 0], 0.085, 0.022, "steel")
        m.disk("火盖", [x, 0.892, 0], 0.065, 0.011, "charcoal")
        for dx, dz in [(1, 0), (-1, 0), (0, 1), (0, -1)]:
            m.box(
                "锅架",
                [x + dx * 0.103, 0.885, dz * 0.103],
                [0.08 if dx else 0.011, 0.03, 0.08 if dz else 0.011],
                "charcoal",
                0.003,
            )
        m.disk("旋钮", [x * 0.225, 0.885, 0.164], 0.023, 0.029, "steel")


def rack_shelf(m, w, d, h, role):
    for x in [-w / 2 + 0.016, w / 2 - 0.016]:
        for z in [-d / 2 + 0.016, d / 2 - 0.016]:
            m.box("钢立柱", [x, h / 2, z], [0.032, h, 0.032], role, 0.004)
    for y in np.linspace(0.08, h - 0.02, 5):
        for x in [-w / 2 + 0.016, w / 2 - 0.016]:
            m.box("层板托架", [x, y, 0], [0.031, 0.04, d], role, 0.003)
        m.plate("实木搁板", [0, y, 0], [w - 0.059, 0.03, d - 0.004], "oak", 0.009)
    for side in (-1, 1):
        m.rod(
            "背部交叉支撑",
            [side * 0.385, 0.1, -0.19],
            [-side * 0.385, h - 0.045, -0.19],
            0.006,
            role,
        )


def open_night(m, w, d, h, role):
    m.legs(w, d, 0.107, role, inset=0.048)
    for y in [0.11, h - 0.014, 0.325]:
        m.plate("实木横板", [0, y, 0], [w, 0.028, d], role, 0.018)
    for x in [-0.21, 0.21]:
        m.box("侧板", [x, 0.302, 0], [0.026, 0.38, d - 0.035], role, 0.005)
    m.box("抽盒", [0, 0.406, -0.019], [0.394, 0.146, 0.342], role, 0.004)
    drawer(m, 0, 0.406, 0.17, 0.396, 0.136, role)


BUILDERS = {
    "recliner": recliner,
    "sleeper": sleeper,
    "gateleg": gateleg,
    "oval": oval,
    "windsor": windsor,
    "shoe_bench": shoe_bench,
    "cube": cube,
    "drawer_desk": drawer_desk,
    "hob": hob,
    "rack_shelf": rack_shelf,
    "open_night": open_night,
    "wet_counter": wet_counter,
}


def everyday(m, spec):
    *_, (w, d, h), shape, role = spec
    if shape in {"storage", "spindle"}:
        bed(m, w, d, h, shape, role)
    elif shape in ("dresser", "flip"):
        storage_case(m, w, d, h, shape, role)
    elif shape in BUILDERS:
        BUILDERS[shape](m, w, d, h, role)
    else:
        return False
    return True
