from __future__ import annotations

import json
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

from scripts.matching_v2 import load_json, score_document, score_job


class MatchingV2Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.algorithm = load_json(ROOT / "config/matching-v2/scoring-algorithm.json")
        cls.preferences = load_json(ROOT / "config/matching-v2/preferences.shanghai-pm.json")
        cls.gold = load_json(ROOT / "fixtures/matching-gold-standard-v1.json")

    def test_gold_standard_has_40_complete_jds_and_four_classes(self) -> None:
        jobs = self.gold["jobs"]
        self.assertGreaterEqual(len(jobs), 40)
        self.assertEqual({job["human_recommendation"] for job in jobs}, {"优先推荐", "可以考虑", "信息不足", "不推荐"})
        self.assertTrue(all(len(job["job_description_raw"]) >= 80 and len(job["responsibilities"]) >= 20 for job in jobs))

    def test_unknown_dimensions_do_not_create_false_score_penalties(self) -> None:
        result = score_document({"jobs": self.gold["jobs"]}, self.algorithm, self.preferences)
        insufficient = [job for job in result["jobs"] if job["human_recommendation"] == "信息不足"]
        self.assertTrue(insufficient)
        self.assertTrue(all(job["recommendation"] in {"优先推荐", "可以考虑"} for job in insufficient))
        self.assertTrue(all(job["match_score"] is not None for job in insufficient))
        self.assertTrue(all(job["evidence_confidence"] < 0.7 for job in insufficient))

    def test_all_human_hard_filters_are_rejected(self) -> None:
        result = score_document({"jobs": self.gold["jobs"]}, self.algorithm, self.preferences)
        rejected = [job for job in result["jobs"] if job["human_recommendation"] == "不推荐"]
        self.assertTrue(all(job["recommendation"] == "不推荐" and job["hard_filter_reasons"] for job in rejected))

    def test_top_10_agrees_with_human_recommend_or_consider_at_least_eight(self) -> None:
        result = score_document({"jobs": self.gold["jobs"]}, self.algorithm, self.preferences)
        top = sorted(result["jobs"], key=lambda job: (job["match_score"], job["evidence_confidence"]), reverse=True)[:10]
        agreement = sum(job["human_recommendation"] in {"优先推荐", "可以考虑"} and job["recommendation"] in {"优先推荐", "可以考虑"} for job in top)
        self.assertGreaterEqual(agreement, 8)

    def test_unknown_is_not_negative_but_lowers_confidence(self) -> None:
        complete = self.gold["jobs"][0]
        uncertain = self.gold["jobs"][20]
        scored_complete = score_job(complete, self.algorithm, self.preferences)
        scored_uncertain = score_job(uncertain, self.algorithm, self.preferences)
        self.assertGreaterEqual(scored_uncertain["match_score"], 70)
        self.assertLess(scored_uncertain["evidence_confidence"], scored_complete["evidence_confidence"])
        self.assertIn(scored_uncertain["recommendation"], {"优先推荐", "可以考虑"})

    def test_resume_profile_uses_three_weighted_dimensions(self) -> None:
        preferences = load_json(ROOT / "config/matching-v2/preferences.resume-pm.json")
        weights = preferences["weights"]
        self.assertEqual({k: v for k, v in weights.items() if v > 0}, {
            "direction_fit": 30,
            "responsibility_fit": 60,
            "city_fit": 10,
        })
        self.assertEqual(sum(weights.values()), 100)
        # 方向：交易/履约等强方向为 priority，纯“用户产品”回退标签为 adjacent
        priority = preferences["priority_directions"]
        adjacent = preferences["adjacent_directions"]
        self.assertIn("交易", priority)
        self.assertIn("履约", priority)
        self.assertNotIn("用户产品", priority)
        self.assertIn("用户产品", adjacent)
        high_job = score_job({
            "title": "交易产品经理",
            "job_description_raw": "职位描述\n需求分析、方案设计、版本迭代、增长转化、交易订单履约、指标体系数据分析、A/B实验、上线迭代验证。",
            "responsibilities": "需求分析、方案设计、版本迭代、增长转化、交易订单履约、指标体系数据分析、A/B实验、上线迭代验证。",
            "city": "上海",
            "directions": ["交易"],
            "verification_status": "captured_jd",
        }, self.algorithm, preferences)
        low_job = score_job({
            "title": "B端产品经理",
            "job_description_raw": "职位描述\n负责企业内部系统。",
            "responsibilities": "负责企业内部系统。",
            "city": "北京",
            "directions": ["B端产品"],
            "verification_status": "captured_jd",
        }, self.algorithm, preferences)
        self.assertGreater(high_job["match_score"], low_job["match_score"])
        # 简历版模型不输出推荐结论标签，只给分数
        self.assertIsNone(high_job["recommendation"])

    def test_cli_writes_versioned_output(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "scored.json"
            completed = subprocess.run(
                ["python3", str(ROOT / "scripts/score-jobs-v2.py"), str(ROOT / "fixtures/matching-gold-standard-v1.json"), "--output", str(output)],
                cwd=ROOT,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(completed.returncode, 0, completed.stderr)
            document = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(document["metadata"]["scoring_algorithm_version"], "matching-v2.1.0")
            self.assertEqual(document["metadata"]["preference_version"], "shanghai-pm-preferences-v1.0.0")
            self.assertEqual(len(document["jobs"][0]["score_components"]), 16)
            self.assertLessEqual(len(document["jobs"][0]["positive_evidence"]), 3)


if __name__ == "__main__":
    unittest.main()
