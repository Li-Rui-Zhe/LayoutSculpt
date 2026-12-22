# Adapted from LayoutSculpt for standalone use in LayoutLens.
"""Export a single-output ONNX model from M2-DA or LayoutLens v0.1.0."""

import argparse
from pathlib import Path
from tempfile import TemporaryDirectory


def convert_legacy(source, output):
    import onnx

    if source.resolve() == output.resolve():
        raise ValueError("Choose a separate ONNX output path")
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as temporary:
        exported = Path(temporary) / "LayoutLens.onnx"
        onnx.utils.extract_model(
            str(source), str(exported), ["image"], ["logits"], infer_shapes=False
        )
        exported.replace(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "checkpoint", type=Path, help="M2_DA_FT_v2_best.pt or a v0.1.0 ONNX file"
    )
    parser.add_argument(
        "output", type=Path, help="Destination for the exported ONNX model"
    )
    parser.add_argument(
        "--single-output",
        action="store_true",
        help="Extract fitted logits from v0.1.0 ONNX",
    )
    args = parser.parse_args()

    if args.output.resolve() == args.checkpoint.resolve():
        parser.error("Choose a separate ONNX output path")

    if args.single_output:
        convert_legacy(args.checkpoint, args.output)
        return

    import numpy as np
    import segmentation_models_pytorch as smp
    import torch

    torch.set_num_threads(2)
    scalar = np._core.multiarray.scalar
    # The released checkpoint includes NumPy training metrics as well as tensors.
    with torch.serialization.safe_globals(
        [
            (scalar, "numpy.core.multiarray.scalar"),
            np.dtype,
            np.dtypes.Float64DType,
            np.dtypes.Float32DType,
            np.dtypes.Int64DType,
        ]
    ):
        checkpoint = torch.load(args.checkpoint, map_location="cpu", weights_only=True)

    model = smp.Unet(encoder_name="resnet34", encoder_weights=None, classes=4)
    model.load_state_dict(checkpoint.get("model_state_dict", checkpoint))
    model.eval()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with (
        TemporaryDirectory(dir=args.output.parent) as temporary,
        torch.inference_mode(),
    ):
        exported = Path(temporary) / "structure.onnx"
        torch.onnx.export(
            model,
            torch.zeros(1, 3, 512, 512),
            str(exported),
            input_names=["image"],
            output_names=["logits"],
            opset_version=17,
            dynamo=False,
            external_data=False,
        )
        exported.replace(args.output)


if __name__ == "__main__":
    main()
