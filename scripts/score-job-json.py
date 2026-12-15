#!/usr/bin/env python3
"""Score a single job from stdin and print the result as JSON.

Reads one JSON object from stdin and writes a JSON result to stdout. The input
may be either a full site-shaped job (with `evaluation`) or a minimal record
built from the BOSS list page (title, raw JD text, responsibilities,
requirements, experience, education, salary, city, district, company).

When `evaluation` is missing, it is derived with the same rules the OCR
pipeline uses (`ocr_pipeline_lib.evaluation_for`), so the score matches what the
site data would produce. Used by the local capture bridge so the extension can
decide whether a job passes the user's score threshold before favoriting it.

Usage:
    echo '{"title":"...","job_description_raw":"..."}' | .venv/bin/python scripts/score-job-json.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from matching_v2 import load_json, score_job  # noqa: E402
from ocr_pipeline_lib import (  # noqa: E402
    UNKNOWN,
    evaluation_for,
    infer_direction,
    split_jd,
)

ROOT = Path(__file__).resolve().parents[1]
ALGORITHM = ROOT / "config/matching-v2/scoring-algorithm.json"
PREFERENCES = ROOT / "config/matching-v2/preferences.shanghai-pm.json"

JD_HEADINGS = ("职位描述", "岗位描述", "岗位职责", "职位职责", "工作职责", "职责概述", "职责描述")
REQUIREMENT_HEADINGS = ("任职要求", "职位要求", "岗位要求", "任职资格")


def text(value: object) -> str:
    if value is None:
        return ""
    return str(value).strip()


def prepare(job: dict) -> dict:
    """Fill the fields the scorer needs, deriving evaluation when absent."""
    detail = text(job.get("job_description_raw")) or text(job.get("description"))
    responsibility = text(job.get("responsibilities")) or text(job.get("responsibility_summary"))
    requirement = text(job.get("requirements")) or text(job.get("qualification_summary"))
    if responsibility in ("", UNKNOWN):
        responsibility = ""
    if requirement in ("", UNKNOWN):
        requirement = ""

    if detail and (not responsibility or not requirement):
        detected_resp, detected_req = split_jd(detail)
        if responsibility in ("", UNKNOWN) and detected_resp != UNKNOWN:
            responsibility = detected_resp
        if requirement in ("", UNKNOWN) and detected_req != UNKNOWN:
            requirement = detected_req

    # A detail string may carry both sections; split it as a fallback.
    if detail and not detail.startswith(tuple(JD_HEADINGS)):
        detail = detail

    title = text(job.get("title")) or UNKNOWN
    directions = job.get("directions")
    if not isinstance(directions, list) or not directions:
        directions = infer_direction(title, detail)

    prepared = dict(job)
    prepared["title"] = title
    prepared["job_description_raw"] = detail or UNKNOWN
    prepared["responsibilities"] = responsibility or UNKNOWN
    prepared["requirements"] = requirement or UNKNOWN
    prepared["city"] = text(job.get("city")) or "上海"
    if not isinstance(job.get("evaluation"), dict):
        experience = text(job.get("workExperience")) or UNKNOWN
        prepared["evaluation"] = evaluation_for(
            title,
            detail,
            directions if isinstance(directions, list) else [],
            experience,
            responsibility or UNKNOWN,
        )
    return prepared


def main() -> None:
    raw = sys.stdin.read()
    if not raw.strip():
        print(json.dumps({"error": "empty input"}, ensure_ascii=False))
        sys.exit(1)
    job = json.loads(raw)
    if not isinstance(job, dict):
        print(json.dumps({"error": "job must be an object"}, ensure_ascii=False))
        sys.exit(1)
    result = score_job(prepare(job), load_json(ALGORITHM), load_json(PREFERENCES))
    print(json.dumps({
        "match_score": result.get("match_score"),
        "score": result.get("score"),
        "recommendation": result.get("recommendation"),
        "evidence_confidence": result.get("evidence_confidence"),
        "hard_filter_reasons": result.get("hard_filter_reasons", []),
        "missing_information": result.get("missing_information", []),
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
