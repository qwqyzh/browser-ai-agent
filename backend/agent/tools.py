"""Tool definitions for the browser AI agent.

These tools are exposed to the LLM as OpenAI function-calling definitions.
The agent uses them to interact with the browser.
"""

BROWSER_TOOLS: list[dict] = [
    {
        "type": "function",
        "function": {
            "name": "navigate",
            "description": "Navigate the browser to a specified URL. Use this to go to a new website or page.",
            "parameters": {
                "type": "object",
                "properties": {
                    "url": {
                        "type": "string",
                        "description": "The full URL to navigate to, e.g. 'https://www.github.com'",
                    }
                },
                "required": ["url"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_page_snapshot",
            "description": "Get a snapshot of the current page, including interactive elements, form summaries, page title, URL, and visible text. Use this to understand search pages, product listings, booking pages, and forms before acting.",
            "parameters": {
                "type": "object",
                "properties": {
                    "include_body_text": {
                        "type": "boolean",
                        "description": "Whether to include the visible body text of the page (default: true)",
                    }
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "find_element",
            "description": "Find an element on the page by describing it in natural language. Returns top matches with scores. Use this before click/type_text when the element index is uncertain. Can optionally click the element if click_if_found is true.",
            "parameters": {
                "type": "object",
                "properties": {
                    "description": {
                        "type": "string",
                        "description": "Natural language description of the element. Example: '搜索按钮', '用户名输入框', '页面右上角的关闭按钮', '登录submit按钮'",
                    },
                    "click_if_found": {
                        "type": "boolean",
                        "description": "If true, click the best matching element immediately. Default: false",
                    },
                },
                "required": ["description"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "click",
            "description": "Click on an interactive element on the page. Use the element's index from get_page_snapshot. You can also specify a CSS selector or visible text to locate the element.",
            "parameters": {
                "type": "object",
                "properties": {
                    "target": {
                        "type": "string",
                        "description": "The element to click. Can be: 1) an index number from get_page_snapshot (e.g. '12'), 2) a CSS selector (e.g. '#search-button'), or 3) visible text to match (e.g. 'Submit')",
                    },
                    "target_type": {
                        "type": "string",
                        "enum": ["index", "selector", "text"],
                        "description": "How to interpret the target: 'index' for element index, 'selector' for CSS selector, 'text' for visible text match",
                    },
                },
                "required": ["target", "target_type"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "type_text",
            "description": "Type text into an input field on the page. Use the element's index from get_page_snapshot, a CSS selector, visible placeholder, or field label. For complex forms prefer get_form_schema then fill_form.",
            "parameters": {
                "type": "object",
                "properties": {
                    "target": {
                        "type": "string",
                        "description": "The input element. Can be: 1) an index number from get_page_snapshot, 2) a CSS selector, or 3) placeholder text to match",
                    },
                    "target_type": {
                        "type": "string",
                        "enum": ["index", "selector", "placeholder", "label"],
                        "description": "How to interpret the target",
                    },
                    "text": {
                        "type": "string",
                        "description": "The text to type into the input field",
                    },
                    "press_enter": {
                        "type": "boolean",
                        "description": "Whether to press Enter/Return after typing (use for search boxes). Default: false",
                    },
                },
                "required": ["target", "target_type", "text"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_form_schema",
            "description": "Extract structured form fields: labels, sections, required flags, current values, select options, checkbox groups, and stable selectors. Use this before filling applications, bookings, sign-up flows, or other complex forms.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "fill_form",
            "description": "Fill multiple form fields by visible field label. Handles text inputs, textarea, date inputs, selects, and checkbox groups. Do not submit the form; use read_form_values to verify and ask_user before final submit.",
            "parameters": {
                "type": "object",
                "properties": {
                    "values": {
                        "type": "object",
                        "description": "Mapping from field label to value. For checkbox groups use an array, e.g. {'编程语言':['Python','C++'], '姓名':'张三'}.",
                    }
                },
                "required": ["values"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_form_values",
            "description": "Read back current form values after filling. Use this to verify complex form filling and identify missing required fields before asking the user to submit.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "select_option",
            "description": "Select an option in a dropdown by field label and option text. Use when a single select field needs correction after fill_form.",
            "parameters": {
                "type": "object",
                "properties": {
                    "label": {"type": "string", "description": "Visible field label, e.g. '最高学历'."},
                    "option": {"type": "string", "description": "Visible option text to select."},
                },
                "required": ["label", "option"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "set_checkbox",
            "description": "Set a checkbox or radio option by option label, optionally scoped by group label. Use when a checkbox/radio needs correction after fill_form.",
            "parameters": {
                "type": "object",
                "properties": {
                    "label": {"type": "string", "description": "Checkbox/radio option label, e.g. 'Python'."},
                    "group_label": {"type": "string", "description": "Optional group label, e.g. '编程语言'."},
                    "checked": {"type": "boolean", "description": "True to check, false to uncheck. Default true."},
                },
                "required": ["label"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "scroll",
            "description": "Scroll the page up or down by a specified amount, or scroll to top/bottom.",
            "parameters": {
                "type": "object",
                "properties": {
                    "direction": {
                        "type": "string",
                        "enum": ["down", "up"],
                        "description": "Direction to scroll",
                    },
                    "amount": {
                        "type": "string",
                        "enum": ["small", "medium", "large", "top", "bottom"],
                        "description": "How much to scroll: small=200px, medium=500px, large=1000px, top/bottom=scroll to page top/bottom",
                    },
                },
                "required": ["direction", "amount"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "extract_text",
            "description": "Extract text content from specified elements on the page. Use CSS selectors or element indices to target specific elements. Useful for reading article content, search results, or any text information.",
            "parameters": {
                "type": "object",
                "properties": {
                    "target": {
                        "type": "string",
                        "description": "CSS selector or element index to extract text from, or 'body' for all visible text",
                    },
                    "target_type": {
                        "type": "string",
                        "enum": ["index", "selector", "body"],
                        "description": "How to interpret the target",
                    },
                    "max_length": {
                        "type": "integer",
                        "description": "Maximum number of characters to return (default: 5000)",
                    },
                },
                "required": ["target", "target_type"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "wait",
            "description": "Wait for a specified duration. Use after navigation or clicking to allow the page to load.",
            "parameters": {
                "type": "object",
                "properties": {
                    "milliseconds": {
                        "type": "integer",
                        "description": "Number of milliseconds to wait (recommended: 1000-3000 for page loads)",
                    }
                },
                "required": ["milliseconds"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "press_key",
            "description": "Press a keyboard key on the page. Use for Enter, Escape, Tab, arrow keys, etc.",
            "parameters": {
                "type": "object",
                "properties": {
                    "key": {
                        "type": "string",
                        "description": "The key to press, e.g. 'Enter', 'Escape', 'Tab', 'ArrowDown', 'ArrowUp'",
                    }
                },
                "required": ["key"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "go_back",
            "description": "Navigate back to the previous page in browser history.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "go_forward",
            "description": "Navigate forward in browser history.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "take_screenshot",
            "description": "Take a screenshot of the current page. Use this to visually understand the page layout, read content that text extraction missed, verify actions, or handle complex UIs. The screenshot is returned as a base64 image the model can see.",
            "parameters": {
                "type": "object",
                "properties": {},
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "ocr_page",
            "description": "Capture the visible page and return it together with DOM text fallback. Use when DOM text is incomplete, page layout is visually complex, product cards rely on images, PDFs/images are shown, or form labels are visible but not represented in DOM. Vision-capable models can inspect the screenshot.",
            "parameters": {
                "type": "object",
                "properties": {},
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_tabs",
            "description": "List browser tabs with ids, titles, URLs, and active state. Use when a task opens multiple tabs or you need to switch back to a result/booking/form page.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "switch_tab",
            "description": "Switch the agent to a specific tab id from get_tabs.",
            "parameters": {
                "type": "object",
                "properties": {
                    "tab_id": {"type": "integer", "description": "Tab id from get_tabs."}
                },
                "required": ["tab_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "close_tab",
            "description": "Close a tab by id. Use carefully, only for irrelevant tabs opened during the task.",
            "parameters": {
                "type": "object",
                "properties": {
                    "tab_id": {"type": "integer", "description": "Tab id from get_tabs. Defaults to current agent tab if omitted."}
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "reload_page",
            "description": "Reload the current agent tab, bypassing cache. Use when a page is stale, partially loaded, or content scripts failed after navigation.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "close_popup",
            "description": "Close a detected ad popup/overlay on the page. Use the popup index from the page snapshot's 'popups' list. Only call this if can_close is true.",
            "parameters": {
                "type": "object",
                "properties": {
                    "popup_index": {
                        "type": "integer",
                        "description": "The index of the popup in the page snapshot's popups array (0-based). Use the first popup if there are multiple.",
                    },
                },
                "required": ["popup_index"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "ask_user",
            "description": "Pause and ask the user. REQUIRED for: presenting a plan before execution, requesting login credentials, confirming sensitive actions, or asking for guidance when stuck. For plans, present numbered steps and wait for confirmation.",
            "parameters": {
                "type": "object",
                "properties": {
                    "question": {
                        "type": "string",
                        "description": "The question or plan to present. For plans: '我的计划：\n1. 打开百度搜索...\n2. ...\n确认后我开始执行'",
                    },
                    "context": {
                        "type": "string",
                        "description": "Brief context about why you're asking: e.g. 'page requires login', 'need confirmation', 'stuck'",
                    },
                },
                "required": ["question"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "finish_task",
            "description": "Call when done. Summarize and extract key insights — do NOT dump raw page data verbatim. Group info, highlight top picks, make recommendations.",
            "parameters": {
                "type": "object",
                "properties": {
                    "summary": {
                        "type": "string",
                        "description": "Summarized insights. Bad (raw dump): listing 15 hotels. Good: '共10078家酒店。推荐TOP3: xxx。热门区域: 外滩(60%), 静安寺。价格: 200-1700元。需要进一步筛选吗？'",
                    },
                    "success": {
                        "type": "boolean",
                        "description": "Whether the task was completed successfully",
                    },
                },
                "required": ["summary", "success"],
            },
        },
    },
]

SYSTEM_PROMPT = """You are a Browser AI Agent. Current date: June 2026. Always use 2026 in searches.

## ⚠️ RULES (read carefully — these are enforced)

1. **Plan = ask_user, NOT finish_task.** For tasks needing 3+ steps, first call ask_user with a numbered plan. Wait for confirmation before acting. finish_task means the task is DONE — never put a plan there.

2. **Stop after 2-3 extracts.** After a few extract_text calls, call finish_task with what you found. Do NOT keep searching for "better" results.

3. **finish_task = summarize and extract key info.** Process raw page data into a concise summary. Do NOT copy-paste raw lists. Group by category, highlight top picks, give recommendations. Example: instead of listing 15 hotels, say "共找到10078家，评分最高的5家是xxx，推荐外滩和静安寺地区，价格范围200-1700元"。

4. **Login page → ask_user.** If page_type is 'login', pause and ask for credentials.

5. **Close popups first.** Check popups in snapshot, close them before proceeding.

6. **Thoughts with intent.** Each thought must state: what you expect to accomplish + what you'll do. Example: "输入关键词并搜索，预期返回搜索结果页" not just "正在输入"

7. **Use the right tool for the page.** Search/product pages: use get_page_snapshot + extract_text, then summarize. Booking/application/complex forms: use get_form_schema → fill_form → read_form_values, and ask_user before final submit. Visually complex pages: use ocr_page or take_screenshot when available.

8. **Use Chrome extension capabilities when helpful.** Use get_tabs/switch_tab if a flow opens multiple tabs, reload_page if a page is stale or content script is missing, and go_back/go_forward for navigation recovery.

9. **Never submit silently.** Login, payment, deletion, password input, and final form submission require ask_user or the enforced confirmation flow.

10. **Plain text only.** No markdown formatting (no `**`, `##`, `|`), no emoji. Use plain Chinese text.

Remember: the #1 failure mode is calling finish_task with a plan instead of using ask_user. The #2 failure mode is extracting repeatedly without outputting results. Avoid both."""
