"""JD 文本切分与方向推断（自动收藏评分链路专用）。"""
from __future__ import annotations

import re

UNKNOWN = "unknown"
JD_HEADINGS = ("职位描述", "岗位描述", "岗位职责", "职位职责", "工作职责", "职责概述", "职责描述")
REQUIREMENT_HEADINGS = ("任职要求", "职位要求", "岗位要求", "任职资格")


def clean_lines(text: str) -> list[str]:
    lines: list[str] = []
    for raw in text.splitlines():
        line = re.sub(r"\s+", " ", raw).strip()
        if line and line not in lines:
            lines.append(line)
    return lines


def infer_direction(title: str, text: str) -> list[str]:
    from product_directions import infer_product_directions

    return infer_product_directions(title, text)


def split_jd(detail_text: str) -> tuple[str, str]:
    lines = clean_lines(detail_text)
    responsibility = UNKNOWN
    qualification = UNKNOWN

    def is_heading(line: str, markers: tuple[str, ...]) -> bool:
        normalized = re.sub(r"^[\[【(（\s]+|[\]】)）\s]+$", "", line).strip()
        normalized = re.sub(r"^(?:[一二三四五六七八九十\d]+[、.．)]\s*)", "", normalized)
        return any(normalized == marker or normalized.startswith(f"{marker}:") or normalized.startswith(f"{marker}：") for marker in markers)

    responsibility_index = next(
        (index for index, line in enumerate(lines) if is_heading(line, JD_HEADINGS)),
        None,
    )
    requirement_index = next(
        (index for index, line in enumerate(lines) if is_heading(line, REQUIREMENT_HEADINGS)),
        None,
    )
    if responsibility_index is not None:
        end = requirement_index if requirement_index is not None and requirement_index > responsibility_index else len(lines)
        responsibility = " ".join(lines[responsibility_index + 1:end])[:1200].strip(" ：:;；") or UNKNOWN
    if requirement_index is not None:
        qualification = " ".join(lines[requirement_index + 1:])[:1200].strip(" ：:;；") or UNKNOWN
    return responsibility, qualification
