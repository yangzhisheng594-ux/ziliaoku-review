import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import changjiang_yuketang_cli as ykt


class ExamRefTests(unittest.TestCase):
    def test_exam_and_trans_links_carry_classroom_and_exam_id(self):
        self.assertEqual(
            ykt.exam_ref_from_url("https://changjiang.yuketang.cn/v2/web/exam/25527010/2169917?status=1"),
            ("25527010", "2169917"),
        )
        self.assertEqual(
            ykt.exam_ref_from_url("https://changjiang.yuketang.cn/v2/web/trans/25527010/2169917?status=1"),
            ("25527010", "2169917"),
        )
        self.assertEqual(
            ykt.exam_ref_from_url("https://changjiang-exam.yuketang.cn/result/2169917?isFrom=2"),
            ("", "2169917"),
        )
        self.assertIsNone(
            ykt.exam_ref_from_url("https://changjiang.yuketang.cn/v2/web/student-lesson-report/21178615/1507589654659525376")
        )


class ExamGateTests(unittest.TestCase):
    def test_closed_review_is_refused(self):
        cover = {"show_perm": False, "result": {"status": 4}, "show_score_time": 0, "server_time": 100}
        self.assertIn("没有开放", ykt.exam_review_block_reason(cover))

    def test_unfinished_or_absent_exam_is_refused(self):
        self.assertIn("还在进行中", ykt.exam_review_block_reason({"show_perm": True, "result": {"status": 1}}))
        self.assertIn("还没交卷", ykt.exam_review_block_reason({"show_perm": True, "result": {"status": 6}}))

    def test_not_yet_released_is_refused(self):
        cover = {"show_perm": True, "result": {"status": 4}, "show_score_time": 200, "server_time": 100}
        self.assertIn("还没到", ykt.exam_review_block_reason(cover))

    def test_open_review_passes(self):
        cover = {"show_perm": True, "result": {"status": 4}, "show_score_time": 0, "server_time": 100}
        self.assertEqual(ykt.exam_review_block_reason(cover), "")


class ExamParseTests(unittest.TestCase):
    paper = {
        "problems": [
            {
                "problem_id": "p1",
                "ProblemType": 1,
                "TypeText": "单选题",
                "Body": "<p>1+1=?</p>",
                "Options": [{"key": "A", "value": "1"}, {"key": "B", "value": "2"}],
                "score": 5,
                "Answer": ["B"],
                "Remark": "<p>基础题</p>",
            },
            {
                "problem_id": "p2",
                "ProblemType": 5,
                "Body": "<p>简述题</p>",
                "score": 10,
            },
        ]
    }
    results = {
        "problem_results": [
            {"problem_id": "p2", "result": [], "grade": -1, "finished": False},
            {"problem_id": "p1", "result": ["B"], "grade": 5, "correct": True, "answer": ["B"]},
        ]
    }

    def test_aligns_by_problem_id_and_keeps_paper_order(self):
        questions = ykt.parse_exam_paper(self.paper, self.results, {"show_answer": False})
        self.assertEqual([q["problem_id"] for q in questions], ["p1", "p2"])
        first, second = questions
        self.assertEqual(first["body"], "1+1=?")
        self.assertEqual(first["options"][1], {"key": "B", "text": "2"})
        self.assertEqual(first["my_answer"], "B")
        self.assertEqual(first["score"], 5)
        self.assertEqual(first["total_score"], 5)
        self.assertTrue(first["correct"])
        self.assertEqual(first["correct_answer"], "")
        self.assertEqual(first["explanation"], "")
        self.assertIsNone(second["score"])
        self.assertEqual(second["my_answer"], "（未作答）")

    def test_shows_answer_and_remark_only_when_allowed(self):
        questions = ykt.parse_exam_paper(self.paper, self.results, {"show_answer": True})
        self.assertEqual(questions[0]["correct_answer"], "B")
        self.assertEqual(questions[0]["explanation"], "基础题")

    def test_refusal_stops_before_gen_token(self):
        class FakeClient:
            def get_json(self, path, params, context=None):
                self.assert_path = path
                return {
                    "errcode": 0,
                    "data": {
                        "show_perm": False,
                        "result": {"status": 4},
                        "title": "随堂测验四",
                    },
                }

            def request(self, *args, **kwargs):
                raise AssertionError("老师没开放时不应该去拿考试凭证")

        with self.assertRaises(ykt.ApiError) as ctx:
            ykt.fetch_exam_paper(FakeClient(), "2377499", "25528389", {"classroom_id": "25528389"})
        self.assertIn("没有开放", str(ctx.exception))

    def test_host_whitelist(self):
        self.assertEqual(ykt.normalize_exam_host("https://changjiang-exam.yuketang.cn"), "changjiang-exam.yuketang.cn")
        self.assertEqual(ykt.normalize_exam_host("changjiang-exam.yuketang.cn"), "changjiang-exam.yuketang.cn")
        with self.assertRaises(ykt.ApiError):
            ykt.normalize_exam_host("https://evil.example.com")
        with self.assertRaises(ykt.ApiError):
            ykt.normalize_exam_host("http://changjiang-exam.yuketang.cn")

    def test_render_exam_markdown_labels_exam(self):
        questions = ykt.parse_exam_paper(self.paper, self.results, {"show_answer": False})
        markdown = ykt.render_questions_markdown(
            questions,
            "鱼类学实验",
            "随堂测验四",
            "2377499",
            title_suffix="测验与试卷",
            id_label="试卷 ID",
            note="共 2 题。老师关闭了参考答案显示，仅导出题干和你的作答。",
        )
        self.assertIn("# 鱼类学实验 · 随堂测验四 测验与试卷", markdown)
        self.assertIn("试卷 ID：2377499", markdown)
        self.assertIn("老师关闭了参考答案显示", markdown)
        self.assertNotIn("正确答案", markdown)


if __name__ == "__main__":
    unittest.main()