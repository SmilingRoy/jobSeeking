from __future__ import annotations

import json
import re
from copy import deepcopy
from pathlib import Path
from typing import Any

UNKNOWN = "unknown"
HIGH_RECOMMENDATIONS = {"优先推荐", "可以考虑"}
# These are useful enrichment fields, but they are not required to decide
# whether the job itself has enough information for matching.
NON_BLOCKING_INFORMATION_DIMENSIONS = {
    "financing_fit",
    "company_quality",
    "freshness_fit",
    "team_quality",
}


def load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def evidence_text(job: dict[str, Any]) -> str:
    return " ".join(str(job.get(key, "")) for key in (
        "title", "company", "city", "description", "job_description_raw",
        "responsibilities", "requirements", "work_mode",
    ))


def classify_job(job: dict[str, Any], preferences: dict[str, Any]) -> dict[str, str]:
    text = evidence_text(job)
    supplied = job.get("evaluation") if isinstance(job.get("evaluation"), dict) else {}
    title = str(job.get("title", ""))
    city = str(job.get("city", ""))
    priority = preferences["priority_directions"]
    adjacent = preferences["adjacent_directions"]
    excluded = preferences["excluded_directions"]
    groups = preferences.get("responsibility_groups") or (
        ("用户研究", "需求洞察", "行为分析"),
        ("产品规划", "方案设计", "版本迭代"),
        ("增长", "转化", "留存", "召回"),
        ("交易", "订单", "履约", "售后"),
        ("指标", "数据分析", "A/B"),
    )
    # 职责匹配以岗位职责文本（responsibilities）为准；缺失时退回全部证据文本。
    responsibility_text = str(job.get("responsibilities") or job.get("responsibility_summary") or "").strip()
    if responsibility_text in ("", UNKNOWN):
        responsibility_text = text
    categories = sum(any(word in responsibility_text for word in group) for group in groups)
    high_min = int(preferences.get("responsibility_high_min_categories", 5))
    medium_min = int(preferences.get("responsibility_medium_min_categories", 3))
    # 方向匹配优先使用已分类的方向标签（directions），标签缺失时回退到关键词推断。
    tags = [str(value) for value in job.get("directions", []) if value] if isinstance(job.get("directions"), list) else []
    if tags:
        if any(tag in excluded for tag in tags):
            direction_fit = "excluded"
        elif any(tag in priority for tag in tags):
            direction_fit = "priority"
        elif any(tag in adjacent for tag in tags):
            direction_fit = "adjacent"
        else:
            direction_fit = "unknown"
    else:
        direction_fit = "excluded" if any(value in text for value in excluded) else ("priority" if any(value in text for value in priority) else ("adjacent" if any(value in text for value in adjacent) else "unknown"))
    severe_risk = any(risk.get("hard_reject") for risk in job.get("risk_flags", []) if isinstance(risk, dict))
    severities = [risk.get("severity") for risk in job.get("risk_flags", []) if isinstance(risk, dict)]
    inferred = {
        "title_fit": "preferred" if "产品经理" in title else ("unknown" if not title or title == UNKNOWN else "excluded"),
        "city_fit": "match" if city == "上海" else ("unknown" if not city or city == UNKNOWN else "mismatch"),
        "direction_fit": direction_fit,
        "product_form_fit": "priority" if any(value in text for value in ("C端", "App", "小程序", "用户端")) else ("excluded" if any(value in text for value in ("企业SaaS", "ERP", "CRM", "MES")) else "unknown"),
        "product_layer_fit": "priority" if any(value in text for value in ("用户层", "核心链路", "交易链路")) else ("excluded" if any(value in text for value in ("纯内部系统", "开发者平台", "数据基础设施")) else "unknown"),
        "financing_fit": "unknown",
        "responsibility_fit": "high" if categories >= high_min else ("medium" if categories >= medium_min else ("low" if categories >= 1 else "unknown")),
        "role_fit": "preferred" if "产品经理" in title else "unknown",
        "experience_fit": "unknown",
        "company_quality": "unknown",
        "freshness_fit": "unknown",
        "mandatory_requirement_fit": "unknown",
        "team_quality": "unknown",
        "work_mode_fit": "match" if city == "上海" else "unknown",
        "growth_value": "high" if any(value in text for value in priority) else ("medium" if any(value in text for value in adjacent) else "unknown"),
        "risk_fit": "severe" if severe_risk or "严重真实性风险" in text else ("medium" if "medium" in severities else ("light" if "light" in severities else "clear")),
    }
    inferred.update({key: value for key, value in supplied.items() if key in inferred})
    return inferred


def hard_filter_reasons(job: dict[str, Any], evaluation: dict[str, str], algorithm: dict[str, Any]) -> list[str]:
    reasons: list[str] = []
    if job.get("job_status") == "closed":
        reasons.append("job_status=closed")
    for field, rejected in algorithm["hard_filter_values"].items():
        if field == "job_status":
            continue
        if evaluation.get(field) in rejected:
            reasons.append(f"{field}={evaluation[field]}")
    return reasons


def score_job(job: dict[str, Any], algorithm: dict[str, Any], preferences: dict[str, Any]) -> dict[str, Any]:
    output = deepcopy(job)
    evaluation = classify_job(job, preferences)
    components: list[dict[str, Any]] = []
    known_weight = 0.0
    weighted_points = 0.0
    required_weights = {
        dimension: weight for dimension, weight in preferences["weights"].items()
        if dimension not in NON_BLOCKING_INFORMATION_DIMENSIONS
    }
    total_weight = float(sum(required_weights.values()))
    known_required_weight = 0.0
    for dimension, weight in preferences["weights"].items():
        value = evaluation[dimension]
        factor = algorithm["dimensions"][dimension].get(value)
        known = factor is not None
        if known:
            known_weight += weight
            weighted_points += weight * factor
            if dimension in required_weights:
                known_required_weight += weight
        components.append({
            "dimension": dimension,
            "classification": value,
            "weight": weight,
            "known": known,
            "points": round(weight * factor, 2) if known else None,
        })
    match_score = round(weighted_points / known_weight * 100, 1) if known_weight else 0.0
    # OCR pipeline uses responsibility_summary as the normalized field name;
    # accept the public-schema alias too so a complete list-page JD is not
    # incorrectly downgraded to "information insufficient".
    responsibility_text = job.get("responsibilities") or job.get("responsibility_summary")
    required_text = (job.get("job_description_raw"), responsibility_text)
    complete_jd = all(value not in (None, "", UNKNOWN) and len(str(value)) >= 20 for value in required_text)
    capture_factor = 1.0 if job.get("verification_status") == "captured_jd" and complete_jd else 0.55
    evidence_confidence = round(known_required_weight / total_weight * capture_factor, 3)
    hard_reasons = hard_filter_reasons(job, evaluation, algorithm)
    # 简历版模型不设推荐结论标签：直接按分数判定（由调用方用阈值比较）。
    labels_enabled = preferences.get("recommendation_labels", True)
    if hard_reasons:
        recommendation = "不推荐"
    elif not complete_jd:
        recommendation = "信息不足"
    elif not labels_enabled:
        recommendation = None
    else:
        threshold = algorithm["thresholds"]
        if match_score >= threshold["preferred"]:
            recommendation = "优先推荐"
        elif match_score >= threshold["consider"]:
            recommendation = "可以考虑"
        else:
            recommendation = "不推荐"
    if evidence_confidence < float(algorithm.get("confidence_floor_for_recommendation", 0.0)) and recommendation == "优先推荐":
        recommendation = "可以考虑"
    positives = [
        f"{item['dimension']}={item['classification']}"
        for item in sorted(components, key=lambda item: item["points"] or -1, reverse=True)
        if item["known"] and (item["points"] or 0) >= item["weight"] * 0.8
    ][:3]
    missing_items = [
        item for item in job.get("missing_information", [])
        if item != "完整JD或职责证据"
    ] if complete_jd else list(job.get("missing_information", []))
    missing = list(dict.fromkeys([
        *missing_items,
        *(item["dimension"] for item in components
          if not item["known"] and item["dimension"] not in NON_BLOCKING_INFORMATION_DIMENSIONS),
        *([] if complete_jd else ["完整JD或职责证据"]),
    ]))
    output.update({
        "evaluation": evaluation,
        "match_score": match_score,
        "score": match_score if recommendation != "信息不足" else None,
        "evidence_confidence": evidence_confidence,
        "recommendation": recommendation,
        "score_components": components,
        "positive_evidence": positives,
        "risks": job.get("risk_flags", []),
        "missing_information": missing,
        "hard_filter_reasons": hard_reasons,
        "scoring_config_version": f"{algorithm['version']}+{preferences['version']}",
    })
    return output


def score_document(document: dict[str, Any], algorithm: dict[str, Any], preferences: dict[str, Any]) -> dict[str, Any]:
    jobs = [score_job(job, algorithm, preferences) for job in document.get("jobs", [])]
    return {
        "metadata": {
            **document.get("metadata", {}),
            "scoring_algorithm_version": algorithm["version"],
            "preference_version": preferences["version"],
            "job_count": len(jobs),
        },
        "jobs": jobs,
    }
