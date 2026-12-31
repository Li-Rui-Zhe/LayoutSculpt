"""Dimension-aware furniture parts. Coordinates are X/right, Y/up, Z/front."""


def construct(builder, item):
    w, d, h, kind = item["width"], item["depth"], item["height"], item["kind"]
    box, cylinder = builder.box, builder.cylinder
    if kind == "cabinet" and h < 1.2:
        # Keep legs, door gaps and tops at human scale instead of squashing a wardrobe.
        feet = min(0.14, h * 0.22)
        for x in [-w * 0.4, w * 0.4]:
            for z in [-d * 0.35, d * 0.35]:
                cylinder("console_leg", [x, feet / 2, z], 0.018, feet, "metal")
        box("console_body", [0, (h + feet) / 2, 0], [w, h - feet, d], "wood")
        count = max(1, round(w / 0.45))
        for i in range(count):
            x = -w / 2 + (i + 0.5) * w / count
            box(
                "console_door",
                [x, (h + feet) / 2, d / 2],
                [w / count - 0.012, h - feet - 0.04, 0.018],
                "wood",
            )
            box(
                "console_handle",
                [x, h - 0.07, d / 2 + 0.018],
                [min(0.14, w / count * 0.4), 0.008, 0.012],
                "metal",
            )
        box(
            "console_top",
            [0, h - 0.012, 0],
            [w + 0.008, 0.024, d + 0.015],
            "wood",
        )
        return True
    if kind == "table" and h < 0.6:
        box("coffee_table_top", [0, h - 0.025, 0], [w, 0.05, d], "stone")
        box("coffee_table_shelf", [0, 0.13, 0], [w * 0.85, 0.025, d * 0.8], "wood")
        for x in [-w * 0.37, w * 0.37]:
            for z in [-d * 0.32, d * 0.32]:
                cylinder("coffee_table_leg", [x, (h - 0.05) / 2, z], 0.018, h - 0.05, "wood")
        return True
    if kind in {"shower", "shower_walk_in", "shower_open"}:
        base = .05 if kind == "shower" else .012
        box("shower_base", [0, base / 2, 0], [w, base, d], "stone")
        box("shower_drain", [0, base + .004, -d * 0.32], [w * .55, .006, .035], "metal")
        if kind == "shower":
            box("shower_back", [0, h / 2, -d / 2 + .015], [w, h, .03], "stone")
            box("shower_side", [w / 2 - .015, h / 2, 0], [.03, h, d], "stone")
            box("shower_door", [0, h / 2, d / 2 - .018], [w, h - .08, .012], "glass")
        if kind != "shower_open":
            box("shower_glass", [-w / 2 + .018, h / 2, 0], [.012, h - .06, d], "glass")
            for z in [-d / 2, d / 2]:
                cylinder("shower_frame", [-w / 2 + .018, h / 2, z], .009, h, "metal")
        cylinder(
            "shower_riser", [w * 0.15, h * 0.55, -d / 2 + 0.08], 0.013, h * 0.72, "metal"
        )
        box(
            "shower_arm",
            [w * 0.15, h * 0.9, -d * 0.25],
            [0.025, 0.025, d * 0.35],
            "metal",
        )
        cylinder(
            "shower_head",
            [w * 0.15, h * 0.9 - 0.025, -d * 0.08],
            min(0.11, w * 0.15),
            0.025,
            "metal",
        )
        box(
            "thermostat",
            [w * 0.15, h * 0.48, -d / 2 + 0.09],
            [0.2, 0.035, 0.04],
            "metal",
        )
        return True
    if kind == "refrigerator":
        box("fridge_body", [0, h / 2, 0], [w, h, d - 0.035], "white")
        for bottom, top in [(0.05, h * 0.34), (h * 0.34 + 0.014, h - 0.025)]:
            box(
                "fridge_door",
                [0, (bottom + top) / 2, d / 2],
                [w - 0.014, top - bottom, 0.035],
                "white",
            )
            box(
                "fridge_handle",
                [-w * 0.36, top - 0.14, d / 2 + 0.035],
                [0.022, min(0.24, (top - bottom) * 0.6), 0.025],
                "metal",
            )
        box("fridge_plinth", [0, 0.024, d / 2], [w - 0.05, 0.048, 0.025], "dark")
        return True
    return False


def kitchen_details(builder, item):
    w, d, h = item["width"], item["depth"], item["height"]
    if item["kind"] != "counter":
        return
    if item.get("use_id") == "counter_sink" or item.get("white_template") == "sinkCounter":
        sw, sd = min(0.65, w * 0.75), d * 0.65
        builder.box("sink_rim", [0, h + 0.017, 0], [sw, 0.025, sd], "metal")
        builder.box(
            "sink_bowl", [0, h + 0.031, 0], [sw - 0.045, 0.003, sd - 0.045], "dark"
        )
        builder.cylinder(
            "faucet_base", [0, h + 0.15, -sd / 2 - 0.02], 0.016, 0.27, "metal"
        )
        builder.box(
            "faucet_spout", [0, h + 0.28, -sd / 4], [0.025, 0.025, sd / 2], "metal"
        )
    elif item.get("use_id") == "counter_hob" or item.get("white_template") == "hobCounter":
        sw = min(0.68, w * 0.8)
        builder.box("cooktop", [0, h + 0.024, 0], [sw, 0.02, d * 0.7], "dark")
        for x in [-sw * 0.25, sw * 0.25]:
            builder.cylinder(
                "burner_ring", [x, h + 0.04, 0], min(0.10, sw * 0.16), 0.012, "metal"
            )
            builder.cylinder(
                "burner_core", [x, h + 0.049, 0], min(0.068, sw * 0.1), 0.012, "dark"
            )


def construct_basic(builder, item):
    """Low-poly layout preview still communicates a bed, sofa or chair's orientation."""
    w, d, h, kind = item["width"], item["depth"], item["height"], item["kind"]
    b, c = builder.box, builder.cylinder
    if kind == "bed":
        b("bed_frame", [0, h * 0.2, 0], [w, h * 0.3, d], "wood")
        b("mattress", [0, h * 0.45, 0], [w * 0.96, h * 0.22, d * 0.92], "fabric")
        b("headboard", [0, h / 2, -d * 0.46], [w, h, 0.08], "accent")
        for x in [-w * 0.24, w * 0.24]:
            b("pillow", [x, h * 0.62, -d * 0.3], [w * 0.4, h * 0.12, d * 0.19], "fabric")
    elif kind == "sofa":
        b("sofa_seat", [0, h * 0.35, 0], [w, h * 0.4, d], "fabric")
        b("sofa_back", [0, h * 0.66, -d * 0.4], [w, h * 0.68, d * 0.2], "fabric")
        for x in [-w * 0.46, w * 0.46]:
            b("sofa_arm", [x, h * 0.48, 0], [w * 0.08, h * 0.6, d], "accent")
    elif kind in {"table", "desk", "chair"}:
        level = h * 0.55 if kind == "chair" else h - 0.04
        b(
            "seat" if kind == "chair" else "tabletop",
            [0, level, 0],
            [w, 0.055, d],
            "fabric" if kind == "chair" else "wood",
        )
        for x in [-w * 0.39, w * 0.39]:
            for z in [-d * 0.35, d * 0.35]:
                c("leg", [x, level / 2, z], 0.025, level, "wood")
        if kind == "chair":
            b("chair_back", [0, h * 0.78, -d * 0.44], [w, h * 0.4, 0.04], "wood")
    elif kind == "plant":
        c("pot", [0, h * 0.15, 0], min(w, d) * 0.3, h * 0.3, "white")
        c("trunk", [0, h * 0.5, 0], 0.025, h * 0.65, "wood")
        builder.sphere("foliage", [0, h * 0.7, 0], [w / 2, h * 0.3, d / 2], "leaf")
    elif kind in {"sink", "toilet", "bathtub"}:
        b("pedestal", [0, h * 0.35, 0], [w * 0.85, h * 0.7, d * 0.9], "white")
        b("ceramic_top", [0, h * 0.76, 0], [w, h * 0.15, d], "white")
        b("basin_interior", [0, h * 0.84, 0], [w * 0.66, 0.01, d * 0.64], "stone")
        if kind == "toilet":
            b("cistern", [0, h * 0.65, -d * 0.36], [w * 0.85, h * 0.7, d * 0.22], "white")
    else:
        b(
            "rug" if kind == "rug" else "cabinet",
            [0, h / 2, 0],
            [w, h, d],
            "accent" if kind == "rug" else "wood",
        )
        if kind in {"cabinet", "counter"}:
            b("cabinet_seam", [0, h / 2, d / 2 + 0.001], [0.008, h * 0.9, 0.004], "dark")
        if kind == "counter":
            b("countertop", [0, h - 0.01, 0], [w, 0.03, d], "stone")
            kitchen_details(builder, item)
    return True
