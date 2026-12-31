"""原创样板的显式物件分组；不对用户上传模型猜测语义。"""

OBJECTS = [
    ("living_rug", "rug", "living"),
    ("ottoman", "armchair", "living"),
    ("coffee_table", "coffee_table", "living"),
    ("side_table", "side_table", "living"),
    ("island", "counter", "kitchen"),
    ("dining_table", "table", "dining"),
    ("bedroom_rug", "rug", "bedroom"),
]

SAMPLE_OBJECTS = {row[0]: row for row in OBJECTS}
