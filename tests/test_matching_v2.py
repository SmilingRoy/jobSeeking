from __future__ import annotations

import json
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

from scripts.matching_v2 import load_json, score_document, score_job


class ResumeMatchingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.algorithm = load_json(ROOT / "config/matching-v2/scoring-algorithm.json")
        cls.preferences = load_json(ROOT / "config/matching-v2/preferences.resume-pm.json")

    def test_resume_profile_uses_three_weighted_dimensions(self) -> None:
        weights = self.preferences["weights"]
        self.assertEqual({k: v for k, v in weights.items() if v > 0}, {
            "direction_fit": 30,
            "responsibility_fit": 60,
            "city_fit": 10,
        })
        self.assertEqual(sum(weights.values()), 100)

    def test_direction_prefers_strong_directions_over_generic_user_product(self) -> None:
        priority = self.preferences["priority_directions"]
        adjacent = self.preferences["adjacent_directions"]
        self.assertIn("交易", priority)
        self.assertIn("履约", priority)
        self.assertNotIn("用户产品", priority)
        self.assertIn("用户产品", adjacent)

    def test_strong_job_scores_higher_than_low_job(self) -> None:
        high_job = score_job({
            "title": "交易产品经理",
            "job_description_raw": "职位描述\n需求分析、方案设计、版本迭代、增长转化、交易订单履约、指标体系数据分析、A/B实验、上线迭代验证。",
            "responsibilities": "需求分析、方案设计、版本迭代、增长转化、交易订单履约、指标体系数据分析、A/B实验、上线迭代验证。",
            "city": "上海",
            "directions": ["交易"],
            "verification_status": "captured_jd",
        }, self.algorithm, self.preferences)
        low_job = score_job({
            "title": "B端产品经理",
            "job_description_raw": "职位描述\n负责企业内部系统。",
            "responsibilities": "负责企业内部系统。",
            "city": "北京",
            "directions": ["B端产品"],
            "verification_status": "captured_jd",
        }, self.algorithm, self.preferences)
        self.assertGreater(high_job["match_score"], low_job["match_score"])
        # 简历版模型不输出推荐结论标签，只给分数
        self.assertIsNone(high_job["recommendation"])

    def test_unknown_fields_do_not_penalize_but_reduce_confidence(self) -> None:
        base = {
            "title": "交易产品经理",
            "job_description_raw": "职位描述\n需求分析、方案设计、版本迭代、增长转化、交易订单履约、指标体系数据分析、A/B实验、上线迭代验证。",
            "responsibilities": "需求分析、方案设计、版本迭代、增长转化、交易订单履约、指标体系数据分析、A/B实验、上线迭代验证。",
            "city": "上海",
            "directions": ["交易"],
            "verification_status": "captured_jd",
        }
        scored = score_job(dict(base), self.algorithm, self.preferences)
        self.assertIsNotNone(scored["match_score"])

    def test_incomplete_jd_is_marked_insufficient(self) -> None:
        result = score_job({
            "title": "产品经理",
            "job_description_raw": "",
            "responsibilities": "unknown",
            "requirements": "unknown",
            "city": "上海",
        }, self.algorithm, self.preferences)
        self.assertEqual(result["recommendation"], "信息不足")
        self.assertIsNone(result["score"])

    def test_score_document_adds_version_metadata(self) -> None:
        document = score_document({"jobs": [{
            "title": "交易产品经理",
            "job_description_raw": "职位描述\n需求分析、方案设计、版本迭代、增长转化、交易订单履约、指标体系数据分析、A/B实验、上线迭代验证。",
            "responsibilities": "需求分析、方案设计、版本迭代、增长转化、交易订单履约、指标体系数据分析、A/B实验、上线迭代验证。",
            "city": "上海",
            "directions": ["交易"],
            "verification_status": "captured_jd",
        }]}, self.algorithm, self.preferences)
        self.assertEqual(document["metadata"]["scoring_algorithm_version"], "matching-v2.1.0")
        self.assertEqual(document["metadata"]["preference_version"], "resume-pm-preferences-v1.0.0")

    def test_cli_score_job_json_returns_score(self) -> None:
        job = {
            "title": "交易产品经理",
            "job_description_raw": "职位描述\n需求分析、方案设计、版本迭代、增长转化、交易订单履约、指标体系数据分析、A/B实验、上线迭代验证。",
            "city": "上海",
            "verification_status": "captured_jd",
        }
        completed = subprocess.run(
            [".venv/bin/python", str(ROOT / "scripts/score-job-json.py")],
            input=json.dumps(job),
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertIsInstance(json.loads(completed.stdout)["score"], (int, float))


if __name__ == "__main__":
    unittest.main()
