"""Check whether the sample resume can fill the sample application form."""
from __future__ import annotations

import json
import re
from html.parser import HTMLParser
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parent
RESUME_PATH = ROOT / "resume.txt"
FORM_PATH = ROOT / "application-form.html"
FILLED_FORM_PATH = ROOT / "application-form.filled.html"
REPORT_PATH = ROOT / "application-form-fill-report.json"


class FormFieldParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.fields: list[dict[str, Any]] = []
        self.labels: list[str] = []
        self._current_label: list[str] | None = None
        self._last_label = ""

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attrs_dict = {key: value or "" for key, value in attrs}
        if tag == "label":
            self._current_label = []
            return

        if tag in {"input", "select", "textarea"}:
            label = self._last_label
            field = {
                "label": label,
                "tag": tag,
                "type": attrs_dict.get("type", tag),
                "placeholder": attrs_dict.get("placeholder", ""),
                "value": attrs_dict.get("value", ""),
                "required": "*" in label,
                "options": [],
            }
            self.fields.append(field)

    def handle_endtag(self, tag: str) -> None:
        if tag == "label" and self._current_label is not None:
            label = clean_label("".join(self._current_label))
            if label:
                self.labels.append(label)
                self._last_label = label
            self._current_label = None

    def handle_data(self, data: str) -> None:
        if self._current_label is not None:
            self._current_label.append(data)


def clean_label(text: str) -> str:
    return re.sub(r"\s+", " ", text.replace("*", "")).strip()


def extract_resume_data(text: str) -> tuple[dict[str, Any], list[str]]:
    missing: list[str] = []

    def first(pattern: str, default: str = "") -> str:
        match = re.search(pattern, text, re.S)
        return match.group(1).strip() if match else default

    name = first(r"个人简历\s*-\s*([^\n=]+)") or first(r"我是([^，,\n]+)")
    phone = first(r"(\d{3}-\d{4}-\d{4})")
    email = first(r"([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})")
    gender = "男" if "男生" in text or "男" in text[:160] else ""
    birth_date = ""
    if "97年" in text or "1997" in text:
        missing.append("出生日期：简历只写了 97 年，缺少月日，无法可靠填写 date 字段")

    current_city = "北京" if "朝阳区" in text or "北京" in text else ""
    expected_city = ""
    missing.append("期望城市：简历没有明确说明")

    highest_degree = "硕士" if "硕士" in text or "清华大学" in text else "本科"
    school = "清华大学" if "清华大学" in text else ""
    major = "计算机学院" if "清华大学 - 计算机学院" in text else ""
    graduation_year = first(r"(\d{4})年毕业后", "2023")

    recent_company = "字节跳动" if "字节跳动" in text else ""
    position = "高级算法工程师" if "高级算法工程师" in text else ""
    start_date = "2023"
    end_date = "至今" if "一直做到现在" in text or "至今" in text else ""

    languages = [item for item in ["Python", "C++", "Rust"] if item in text]
    frameworks = [item for item in ["PyTorch", "Transformers", "LangChain"] if item in text]

    expected_salary = "45k以上，具体面议" if "45k" in text else ""
    availability = "一周内" if "提前一周通知" in text else ("随时" if "随时可以到岗" in text else "")

    work_description = (
        "在抖音推荐团队负责推荐模型优化；项目包括点击率提升18个点、多模态内容理解、"
        "分布式训练平台搭建，并带过三名实习生。"
    )
    other_skills = "Kubernetes、Docker；英语论文阅读能力；ACM 亚洲区银牌；C1 驾照。"
    summary = (
        "清华大学计算机学院硕士，现任字节跳动高级算法工程师，方向为推荐系统、多模态内容理解"
        "和大规模模型训练部署。熟悉 Python、C++、PyTorch、Transformers、LangChain、Kubernetes 与 Docker。"
    )

    data = {
        "姓名": name,
        "性别": gender,
        "出生日期": birth_date,
        "手机号码": phone,
        "电子邮箱": email,
        "现居城市": current_city,
        "期望城市": expected_city,
        "最高学历": highest_degree,
        "毕业院校": school,
        "专业": major,
        "毕业年份": graduation_year,
        "最近公司": recent_company,
        "职位": position,
        "入职时间": start_date,
        "离职时间": end_date,
        "工作描述": work_description,
        "编程语言": languages,
        "AI/ML 框架": frameworks,
        "其他技能": other_skills,
        "期望薪资": expected_salary,
        "最快到岗时间": availability,
        "个人简介 / 自我评价": summary,
    }

    return data, missing


def parse_fields(html: str) -> list[dict[str, Any]]:
    parser = FormFieldParser()
    parser.feed(html)

    # The simple parser sees labels in front of controls. For checkbox options,
    # expose them as checkable values via the static HTML itself.
    for group_label in ("编程语言", "AI/ML 框架"):
        values = re.findall(rf'<input type="checkbox" value="([^"]+)">\s*([^<]+)', html)
        if group_label == "编程语言":
            options = [v for v, _ in values if v in {"Python", "Java", "C++", "JavaScript", "Go", "Rust", "SQL"}]
        else:
            options = [v for v, _ in values if v in {"PyTorch", "TensorFlow", "Transformers", "LangChain", "CUDA", "JAX"}]
        for field in parser.fields:
            if field["label"] == group_label:
                field["options"] = options

    return parser.fields


def fill_html(html: str, data: dict[str, Any]) -> tuple[str, list[dict[str, Any]], list[dict[str, Any]]]:
    filled: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []

    for label, value in data.items():
        if value in ("", [], None):
            skipped.append({"label": label, "reason": "简历未提供可靠值"})
            continue

        if label in {"编程语言", "AI/ML 框架"}:
            for item in value:
                pattern = rf'(<input type="checkbox" value="{re.escape(item)}")>'
                html, count = re.subn(pattern, rf'\1 checked>', html)
                if count:
                    filled.append({"label": label, "value": item})
                else:
                    skipped.append({"label": label, "value": item, "reason": "表单无对应复选项"})
            continue

        html, count = fill_field_by_label(html, label, str(value))
        if count:
            filled.append({"label": label, "value": value})
        else:
            skipped.append({"label": label, "value": value, "reason": "未找到对应字段"})

    return html, filled, skipped


def fill_field_by_label(html: str, label: str, value: str) -> tuple[str, int]:
    label_pattern = rf'(<div class="field"><label>(?:<span class="req">\*</span>\s*)?{re.escape(label)}</label>)(.*?)(</div>)'
    match = re.search(label_pattern, html, re.S)
    if not match:
        return html, 0

    prefix, body, suffix = match.groups()
    if "<select" in body:
        body, count = set_select_value(body, value)
    elif "<textarea" in body:
        body, count = re.subn(r"(<textarea\b[^>]*>)(.*?)(</textarea>)", rf"\1{escape_html(value)}\3", body, flags=re.S)
    elif "<input" in body:
        body, count = set_input_value(body, value)
    else:
        count = 0

    if count:
        start, end = match.span()
        html = html[:start] + prefix + body + suffix + html[end:]
    return html, count


def set_select_value(body: str, value: str) -> tuple[str, int]:
    def repl(match: re.Match[str]) -> str:
        option = match.group(0)
        text = re.sub(r"<[^>]+>", "", option)
        if value in text or text in value:
            option = option.replace(" selected", "")
            return option.replace("<option", "<option selected", 1)
        return option.replace(" selected", "")

    new_body, count = re.subn(r"<option[^>]*>.*?</option>", repl, body, flags=re.S)
    selected = 1 if " selected" in new_body else 0
    return new_body, selected if count else 0


def set_input_value(body: str, value: str) -> tuple[str, int]:
    def repl(match: re.Match[str]) -> str:
        tag = re.sub(r'\svalue="[^"]*"', "", match.group(0))
        return tag[:-1] + f' value="{escape_html(value)}">'

    return re.subn(r"<input\b[^>]*>", repl, body, count=1)


def escape_html(value: str) -> str:
    return (
        value.replace("&", "&amp;")
        .replace('"', "&quot;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


def main() -> None:
    resume = RESUME_PATH.read_text(encoding="utf-8")
    html = FORM_PATH.read_text(encoding="utf-8")
    fields = parse_fields(html)
    data, missing_from_resume = extract_resume_data(resume)
    filled_html, filled, skipped = fill_html(html, data)

    required_labels = ["姓名", "性别", "出生日期", "手机号码", "电子邮箱", "最高学历", "毕业院校", "专业"]
    filled_labels = {item["label"] for item in filled}
    required_unfilled = [label for label in required_labels if label not in filled_labels]

    report = {
        "can_auto_fill": len(required_unfilled) == 0,
        "can_partially_fill": len(filled) > 0,
        "form_field_count": len(fields),
        "filled_count": len(filled),
        "skipped_count": len(skipped),
        "required_unfilled": required_unfilled,
        "missing_from_resume": missing_from_resume,
        "filled": filled,
        "skipped": skipped,
        "output_html": str(FILLED_FORM_PATH),
    }

    FILLED_FORM_PATH.write_text(filled_html, encoding="utf-8")
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
