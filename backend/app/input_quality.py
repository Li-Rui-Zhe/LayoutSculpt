"""原图可用性检查；拒绝原图不属于可重试的结构解析错误。"""

from typing import Literal

from pydantic import Field, model_validator

from .public_errors import diagnostic
from .schemas import StrictModel


class InputCheck(StrictModel):
    status: Literal["usable", "rejected"]
    reason: Literal["none", "not_floorplan", "severe_blur", "cropped_structure", "unreadable"]
    evidence: str = Field(min_length=4, max_length=300, description="Cite specific visible evidence beyond a confidence score.")

    @model_validator(mode="after")
    def consistent(self):
        if (self.status == "usable") != (self.reason == "none"):
            raise ValueError(diagnostic("source_check_status"))
        if len(self.evidence.strip()) < 4:
            raise ValueError(diagnostic("source_check_evidence"))
        return self


class SourceImageRejected(Exception):
    def __init__(self, check: InputCheck):
        self.check = check
        self.reason = diagnostic("input_" + check.reason)
        super().__init__(self.reason)
