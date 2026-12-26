import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import changjiang_yuketang_cli as ykt


class DirectLessonImportTests(unittest.TestCase):
    def test_url_candidates_support_query_and_report_paths(self):
        candidates, classroom = ykt.lesson_id_candidates_from_url(
            "https://changjiang.yuketang.cn/v2/web/student-lesson-report/21178615/1507589654659525376/1507606463676725248?x=1"
        )
        self.assertEqual(classroom, "21178615")
        self.assertEqual(candidates[0], "1507606463676725248")
        self.assertIn("1507589654659525376", candidates)

        query_candidates, query_classroom = ykt.lesson_id_candidates_from_url(
            "https://changjiang.yuketang.cn/x?classroom_id=21178615&lesson_id=1507589654659525376"
        )
        self.assertEqual(query_classroom, "21178615")
        self.assertEqual(query_candidates, ["1507589654659525376"])

    def test_html_to_markdown_keeps_images_and_drops_scripts(self):
        text = ykt.html_to_text(
            '<p>题干<img src="/a.png"></p><script>alert(1)</script><ul><li>A 项</li></ul>'
        )
        self.assertIn("题干", text)
        self.assertIn("![题目图片](https://changjiang.yuketang.cn/a.png)", text)
        self.assertIn("A 项", text)
        self.assertNotIn("alert(1)", text)

    def test_collect_questions_merges_list_result_and_answer_detail(self):
        class FakeClient:
            def get_json(self, path, params, context=None):
                if path.endswith("/student/detail"):
                    return {
                        "code": 0,
                        "data": {
                            "detail": {"identityId": "id-1"},
                            "problem": {"studentList": [{
                                "problemId": "p1",
                                "problem_type": 1,
                                "result": ["A"],
                                "score": 1,
                                "correct": True,
                            }]},
                        },
                    }
                if path.endswith("/student/review"):
                    return {"code": 0, "data": {"timelineList": []}}
                if path.endswith("/student-answer"):
                    return {
                        "code": 0,
                        "data": {
                            "content": {
                                "body": "<p>1+1=?</p>",
                                "options": [{"key": "A", "value": "1"}, {"key": "B", "value": "2"}],
                                "answer": ["B"],
                                "remark": "简单计算",
                            },
                            "problem": {"score": 1},
                        },
                    }
                raise AssertionError(path)

        questions = ykt.collect_lesson_questions(FakeClient(), "lesson-1", {"classroom_id": "c1"})
        self.assertEqual(len(questions), 1)
        question = questions[0]
        self.assertEqual(question["body"], "1+1=?")
        self.assertEqual(question["options"][1], {"key": "B", "text": "2"})
        self.assertEqual(question["my_answer"], "A")
        self.assertEqual(question["correct_answer"], "B")
        self.assertEqual(question["score"], 1)
        self.assertTrue(question["correct"])
        self.assertIn("简单计算", question["explanation"])

        markdown = ykt.render_questions_markdown(questions, "鱼类学", "绪论", "lesson-1")
        self.assertIn("## 1. 单选题", markdown)
        self.assertIn("**我的答案：** A", markdown)
        self.assertIn("**正确答案：** B", markdown)

    def test_answer_endpoint_failure_keeps_question_and_notes_error(self):
        class FakeClient:
            def get_json(self, path, params, context=None):
                if path.endswith("/student/detail"):
                    return {
                        "code": 0,
                        "data": {
                            "detail": {"identityId": "id-1"},
                            "problem": {"studentList": [{"problemId": "p1", "body": "题干"}]},
                        },
                    }
                if path.endswith("/student/review"):
                    return {"code": 0, "data": {"timelineList": []}}
                raise ykt.ApiError("HTTP 403 forbidden")

        questions = ykt.collect_lesson_questions(FakeClient(), "lesson-1")
        self.assertEqual(len(questions), 1)
        self.assertIn("403", questions[0]["error"])


if __name__ == "__main__":
    unittest.main()
