/**
 * Reference data for hover tooltips in the template editor and for the Reference panel.
 *
 * Everything here describes Jinja2 3.1 as Hugging Face transformers configures it for
 * `apply_chat_template` (see src/engines/transformers_env.py): an
 * `ImmutableSandboxedEnvironment` with `trim_blocks=True`, `lstrip_blocks=True`, the
 * `loopcontrols` and `generation` extensions, a `json.dumps`-based `tojson`, and the
 * `raise_exception` and `strftime_now` globals. tests/docs.test.ts renders every example
 * on real Jinja2 and on @huggingface/jinja, so the examples and the `hf` flags stay true.
 */

export type DocCategory =
  | "delimiter" // {{ }}, {% %}, {# #}, and whitespace-control forms {%- -%} {{- -}} {%+ +%}
  | "statement" // first word of a {% %} tag: if, for, set, macro, ...
  | "keyword" // words inside expressions: in, not, and, or, is, if/else (inline), recursive, true, false, none
  | "operator" // ~  |  .  []  ==  !=  <  <=  >  >=  +  -  *  /  //  %  **  ()  [:]  =
  | "filter" // after a pipe
  | "test" // after `is`
  | "global" // callable/global names: range, namespace, dict, raise_exception, strftime_now, ...
  | "variable" // names passed in by transformers, and widely used template kwargs
  | "loop" // the special `loop` variable (name "loop") and its attributes
  | "method" // Python methods commonly called in chat templates
  | "message"; // conventional message, content-part and tool-call fields

/**
 * Behaviour that is only true from some release on. A serving engine pins its own
 * versions, so a reader may well be on an older one. Keep such a sentence out of
 * `detail`, and check both sides against the real releases before adding a note.
 * An entry that only mentions another entry's dated fact may name the release inline.
 */
export interface VersionNote {
  package: "transformers" | "Jinja2" | "@huggingface/jinja" | "vLLM";
  /** The first release that behaves this way, in full: "5.21.0". */
  since: string;
  /** What happens from that release on. */
  now: string;
  /** What older versions do instead. */
  before: string;
}

/** A note's versions as a short label, e.g. "transformers 5.21+" or "Jinja2 3.1.5+". */
export const versionLabel = (note: VersionNote): string => `${note.package} ${note.since.replace(/\.0$/, "")}+`;

export interface DocEntry {
  /** `${category}:${name}`, unique. */
  id: string;
  category: DocCategory;
  /** The token text as it appears in a template, e.g. "tojson", "for", "index0", "{%-", "~". */
  name: string;
  /** Call or usage shape when it helps, e.g. "tojson(indent=None, ensure_ascii=False)". */
  signature?: string;
  /** One plain sentence saying what it does. */
  summary: string;
  /** Up to three more sentences: behaviour worth knowing in chat templates, common mistakes. */
  detail?: string;
  /** Behaviour that depends on the version of transformers, a template engine or a serving engine. */
  versions?: VersionNote[];
  /**
   * A short Jinja snippet. When it ends with a `{# → text #}` comment, `text` is what the
   * snippet renders to on Jinja2 (ignoring leading and trailing whitespace).
   */
  example?: string;
  /** Set to false when @huggingface/jinja (the JS engine behind transformers.js) does not support it. Omit when supported. */
  hf?: false;
  /** Set to true for things transformers adds on top of standard Jinja2 (raise_exception, strftime_now, generation, its tojson, loop controls). */
  transformers?: true;
}

type Fields = Omit<DocEntry, "id" | "category" | "name">;

const entry =
  (category: DocCategory) =>
  (name: string, fields: Fields): DocEntry => ({ id: `${category}:${name}`, category, name, ...fields });

const delimiter = entry("delimiter");
const statement = entry("statement");
const keyword = entry("keyword");
const operator = entry("operator");
const filter = entry("filter");
const test = entry("test");
const global = entry("global");
const variable = entry("variable");
const loop = entry("loop");
const method = entry("method");
const message = entry("message");

const DELIMITERS: DocEntry[] = [
  delimiter("{{", {
    summary: "Opens an expression whose value is converted to text and written to the output.",
    detail:
      "Literal text outside tags and `{{ ... }}` expressions are the only things that produce output. `none` prints as the text `None` and an undefined variable prints as nothing, so check optional values before printing them.",
    example: "{{ bos_token }}{{ messages[0].content }}",
  }),
  delimiter("}}", {
    summary: "Closes an expression opened with `{{`.",
    detail:
      "Unlike `%}`, it keeps the newline that follows, so a line holding only an expression still ends with a line break. Write `-}}` to remove it.",
    example: "{{ 'a' }}\n{{ 'b' }}",
  }),
  delimiter("{%", {
    summary: "Opens a statement tag such as `if`, `for`, `set` or `macro`, which controls rendering and prints nothing.",
    detail:
      "transformers renders with `lstrip_blocks=True`, so spaces and tabs between the start of the line and `{%` are removed. Line breaks before the tag, and spaces before a tag in the middle of a line, are kept unless you write `{%-`.",
    example: "{% for role in ['user', 'tool'] %}\n    {% if role == 'user' %}[user]{% endif %}\n{% endfor %} {# → [user] #}",
  }),
  delimiter("%}", {
    summary: "Closes a statement tag.",
    detail:
      "transformers renders with `trim_blocks=True`, so the single newline right after `%}` is removed and a tag on a line of its own leaves no blank line. Anything else after it, including the indentation of the next line, is kept unless you write `-%}`.",
    example: "{% if true %}\n  kept with its two spaces and its newline\n{% endif %}",
  }),
  delimiter("{#", {
    summary: "Opens a comment, which produces no output and ends at `#}`.",
    detail:
      "Comments may span several lines and may contain tags, which makes them handy for switching off part of a template. Like a statement tag, a comment on a line of its own leaves no blank line behind.",
    example: "{# Tool definitions go into the system prompt. #}",
  }),
  delimiter("#}", {
    summary: "Closes a comment.",
    detail: "As with `%}`, the newline directly after it is removed because transformers sets `trim_blocks=True`.",
    example: "first line\n{# a note #}\nsecond line",
  }),
  delimiter("{{-", {
    summary: "Opens an expression and removes all whitespace, including newlines, before it.",
    detail:
      "Use it when the template is indented for readability but the output must not be: `trim_blocks` and `lstrip_blocks` do not touch the whitespace around expressions. Whitespace inside a string literal is never stripped, so that is where intended newlines belong: `{{- '\\n' }}`.",
    example: "<|user|>\n    {{- 'Hi' }} {# → <|user|>Hi #}",
  }),
  delimiter("-}}", {
    summary: "Closes an expression and removes all whitespace, including newlines, after it.",
    detail: "The stripping runs up to the next tag or visible character, across blank lines too.",
    example: "{{ 'Hello' -}}\n\n    {{ 'World' }} {# → HelloWorld #}",
  }),
  delimiter("{%-", {
    summary: "Opens a statement tag and removes all whitespace, including newlines, before it.",
    detail:
      "Chat templates are full of it because every space and newline outside a tag is sent to the model: without the minus, the line breaks and indentation that keep a template readable would leak into the prompt. It strips back to the previous tag or visible character, so text that must end with a newline should carry it inside a string literal such as `{{- '\\n' }}`.",
    example: "{%- for word in ['a', 'b'] %}\n    {{- word }}\n{%- endfor %} {# → ab #}",
  }),
  delimiter("-%}", {
    summary: "Closes a statement tag and removes all whitespace, including newlines, after it.",
    detail:
      "Stronger than the default `trim_blocks` behaviour, which removes one newline only: `-%}` also eats blank lines and the indentation of the following line.",
    example: "{% if true -%}\n\n    yes{% endif %} {# → yes #}",
  }),
  delimiter("{#-", {
    summary: "Opens a comment and removes all whitespace, including newlines, before it.",
    example: "left   {#- a note #}right {# → leftright #}",
  }),
  delimiter("-#}", {
    summary: "Closes a comment and removes all whitespace, including newlines, after it.",
    example: "left{# a note -#}   right {# → leftright #}",
  }),
  delimiter("{%+", {
    summary: "Opens a statement tag but keeps the indentation before it, turning `lstrip_blocks` off for that tag.",
    detail: "Rarely needed: use it when the spaces in front of a tag are part of the prompt.",
    example: "    {%+ if true %}indented by four spaces{% endif %}",
    hf: false,
  }),
  delimiter("+%}", {
    summary: "Closes a statement tag but keeps the newline after it, turning `trim_blocks` off for that tag.",
    detail: "Rarely needed: use it when the line break after a tag is part of the prompt.",
    example: "{% if true +%}\nstarts on a new line{% endif %}",
    hf: false,
  }),
];

const STATEMENTS: DocEntry[] = [
  statement("if", {
    signature: "if condition",
    summary: "Renders its body only when the condition is truthy.",
    detail:
      "Empty strings, empty lists, 0, `none` and undefined variables are all falsy, so `{% if tools %}` covers both a missing and an empty tool list. An `if` block is not a scope: a `{% set %}` inside it is still visible after `{% endif %}`.",
    example: "{% if add_generation_prompt %}<|assistant|>{% endif %}",
  }),
  statement("elif", {
    signature: "elif condition",
    summary: "Checks another condition when the preceding `if` or `elif` was false.",
    example:
      "{% if messages[0].role == 'user' %}U{% elif messages[0].role == 'system' %}S{% else %}?{% endif %}",
  }),
  statement("else", {
    summary: "Starts the fallback branch of an `if`, or the branch a `for` loop renders when it had no items.",
    detail:
      "Unlike Python, the `else` of a `for` loop runs when the sequence was empty or every item was filtered out, not when the loop finished without `break`.",
    example: "{% for tool in [] %}{{ tool.name }}{% else %}no tools{% endfor %} {# → no tools #}",
  }),
  statement("endif", {
    summary: "Closes an `if` block.",
    example: "{% if tools %}Tools are available.{% endif %}",
  }),
  statement("for", {
    signature: "for item in sequence [if condition] [recursive]",
    summary: "Repeats its body once for each item of a sequence, or each key of a dict.",
    detail:
      "Inside the body the special `loop` variable gives the position (`loop.index0`, `loop.first`, `loop.last`). The body is its own scope: a variable set inside is reset on the next iteration and gone after `endfor`, so carry state in a `namespace`. A trailing `if` filters the items, as in `{% for m in messages if m.role != 'system' %}`.",
    example: "{% for message in messages %}\n<|{{ message.role }}|>{{ message.content }}\n{% endfor %}",
  }),
  statement("endfor", {
    summary: "Closes a `for` loop.",
    example: "{% for message in messages %}{{ message.role }} {% endfor %}",
  }),
  statement("set", {
    signature: "set name = value",
    summary: "Assigns a value to a variable, or with `endset` captures a rendered block into it.",
    detail:
      "An assignment made inside a `for` loop or a macro does not survive it; assign to an attribute of a `namespace` object (`{% set ns.found = true %}`) to keep the value. Several names can be unpacked at once: `{% set a, b = 1, 2 %}`.",
    example: "{% set system = messages[0].content if messages[0].role == 'system' else '' %}\n{{ system }}",
  }),
  statement("endset", {
    summary: "Ends a block `set`, which stores everything rendered since `{% set name %}` as one string.",
    detail:
      "The captured text follows the usual whitespace rules, so use `{%-` and `-%}` or `| trim` when it has to be exact. Jinja2 also accepts a filter on the opening tag, `{% set text | trim %}`, which @huggingface/jinja does not.",
    example: "{% set header %}System: {{ 'Be brief.' }}{% endset %}\n{{ header | upper }} {# → SYSTEM: BE BRIEF. #}",
  }),
  statement("macro", {
    signature: "macro name(arg, other=default)",
    summary: "Defines a reusable function that returns the text its body renders.",
    detail:
      "Call it like a function: `{{ render_tool(tool) }}`. Missing arguments are undefined rather than an error, and parameters can have defaults. The body sees top-level variables but not the loop variables of the place it is called from, so pass in what it needs.",
    example:
      "{% macro turn(role, text) %}<|{{ role }}|>{{ text }}<|end|>{% endmacro %}\n{{ turn('user', 'Hi') }} {# → <|user|>Hi<|end|> #}",
  }),
  statement("endmacro", {
    summary: "Closes a `macro` definition.",
    example: "{% macro bold(text) %}**{{ text }}**{% endmacro %}{{ bold('note') }} {# → **note** #}",
  }),
  statement("call", {
    signature: "call macro_name(args)",
    summary: "Calls a macro and hands it the block up to `endcall`, which the macro inserts with `caller()`.",
    detail:
      "Useful for macros that wrap content, such as a turn header and footer around arbitrary text. The block can take arguments from the macro: `{% call(item) each(items) %}` pairs with `caller(item)` inside the macro.",
    example:
      "{% macro turn(role) %}<|{{ role }}|>{{ caller() }}<|end|>{% endmacro %}\n{% call turn('user') %}Hello{% endcall %} {# → <|user|>Hello<|end|> #}",
  }),
  statement("endcall", {
    summary: "Closes a `call` block.",
    example:
      "{% macro quote() %}> {{ caller() }}{% endmacro %}\n{% call quote() %}quoted text{% endcall %} {# → > quoted text #}",
  }),
  statement("filter", {
    signature: "filter name(args)",
    summary: "Applies a filter to everything rendered between it and `endfilter`.",
    detail: "Handy for trimming or re-indenting a whole section without capturing it with `set` first.",
    example: "{% filter upper %}hello {{ 'world' }}{% endfilter %} {# → HELLO WORLD #}",
  }),
  statement("endfilter", {
    summary: "Closes a `filter` block.",
    example: "{% filter trim %}   padded   {% endfilter %}",
  }),
  statement("break", {
    summary: "Leaves the innermost `for` loop immediately.",
    detail:
      "Not part of core Jinja, so it may be a syntax error in other Jinja setups. @huggingface/jinja discards what the same iteration printed before the `break`, so put it first in the loop body.",
    versions: [
      {
        package: "transformers",
        since: "4.45.0",
        now: "transformers enables the `jinja2.ext.loopcontrols` extension, so the tag works in chat templates.",
        before: "The tag is a syntax error.",
      },
      {
        package: "@huggingface/jinja",
        since: "0.4.1",
        now: "The tag is supported.",
        before: "The tag is an error.",
      },
    ],
    example: "{% for n in [1, 2, 3, 4] %}{% if n == 3 %}{% break %}{% endif %}{{ n }}{% endfor %} {# → 12 #}",
    transformers: true,
  }),
  statement("continue", {
    summary: "Skips the rest of the current iteration and moves on to the next item.",
    detail:
      "Not part of core Jinja, so it may be a syntax error in other Jinja setups. @huggingface/jinja discards what the same iteration printed before the `continue`, so put it first in the loop body.",
    versions: [
      {
        package: "transformers",
        since: "4.45.0",
        now: "transformers enables the `jinja2.ext.loopcontrols` extension, so the tag works in chat templates.",
        before: "The tag is a syntax error.",
      },
      {
        package: "@huggingface/jinja",
        since: "0.4.1",
        now: "The tag is supported.",
        before: "The tag is an error.",
      },
    ],
    example: "{% for n in [1, 2, 3, 4] %}{% if n is even %}{% continue %}{% endif %}{{ n }}{% endfor %} {# → 13 #}",
    transformers: true,
  }),
  statement("raw", {
    summary: "Outputs everything up to `endraw` literally, without interpreting Jinja syntax inside it.",
    detail: "The way to print text that contains `{{` or `{%`, such as an example template inside a system prompt.",
    example: "{% raw %}{{ this is not evaluated }}{% endraw %} {# → {{ this is not evaluated }} #}",
    hf: false,
  }),
  statement("endraw", {
    summary: "Closes a `raw` block.",
    example: "{% raw %}{% if %}{% endraw %} {# → {% if %} #}",
    hf: false,
  }),
  statement("generation", {
    summary: "Marks the text the model itself generates, so transformers can build an assistant-token mask.",
    detail:
      "The body renders unchanged, but in transformers a variable set inside it keeps its old value after the block; @huggingface/jinja keeps the new one. The mask helps to train on assistant tokens only. Plain Jinja2 does not know this tag and reports a syntax error.",
    versions: [
      {
        package: "transformers",
        since: "4.43.0",
        now: "transformers accepts the tag and records where its body lands; `apply_chat_template` returns the mask when called with `return_dict=True` and `return_assistant_tokens_mask=True`.",
        before: "The tag is a syntax error.",
      },
      {
        package: "@huggingface/jinja",
        since: "0.5.1",
        now: "The body renders unchanged; there is no mask.",
        before: "0.5.0 silently drops the body, and earlier ones fail on the tag.",
      },
    ],
    example: "<|assistant|>{% generation %}{{ messages[-2].content }}<|end|>{% endgeneration %}",
    transformers: true,
  }),
  statement("endgeneration", {
    summary: "Closes a `generation` block.",
    example: "{% generation %}The model wrote this.{% endgeneration %} {# → The model wrote this. #}",
    transformers: true,
  }),
  statement("include", {
    signature: 'include "name"',
    summary: "Renders another template file in place.",
    detail:
      "A chat template is a single string with no template loader behind it, so in transformers this fails at render time with `no loader for this environment specified`. Put the text in the template itself or in a macro.",
    hf: false,
  }),
  statement("import", {
    signature: 'import "name" as helpers',
    summary: "Loads another template file so that its macros can be called through a name.",
    detail:
      "A chat template has no template loader, so in transformers this fails at render time with `no loader for this environment specified`. Define the macros in the template itself.",
    hf: false,
  }),
  statement("from", {
    signature: 'from "name" import macro_name',
    summary: "Imports selected macros from another template file.",
    detail:
      "A chat template has no template loader, so in transformers this fails at render time with `no loader for this environment specified`. Define the macros in the template itself.",
    hf: false,
  }),
  statement("with", {
    signature: "with name = value",
    summary: "Opens an inner scope, optionally defining variables that exist only until `endwith`.",
    detail: "A `{% set %}` inside the block does not change the variable of the same name outside it.",
    example: "{% with a = 1, b = 2 %}{{ a + b }}{% endwith %} {# → 3 #}",
    hf: false,
  }),
  statement("endwith", {
    summary: "Closes a `with` block.",
    example: "{% with n = 2 %}{{ n * 2 }}{% endwith %}{{ n is defined }} {# → 4False #}",
    hf: false,
  }),
  statement("do", {
    signature: "do expression",
    summary: "Evaluates an expression and discards the result, in Jinja setups that enable the `do` extension.",
    detail:
      "transformers does not enable `jinja2.ext.do`, so `{% do %}` is a syntax error in chat templates (`Encountered unknown tag 'do'`). It is mostly seen as `{% do items.append(x) %}`, which the immutable sandbox would reject anyway; write `{% set ns.items = ns.items + [x] %}` instead.",
    hf: false,
  }),
];

const KEYWORDS: DocEntry[] = [
  keyword("in", {
    summary: "Checks whether a value is in a list, a string or a dict's keys, and names the sequence in a `for` tag.",
    detail:
      "`'tool_calls' in message` checks for a key and `'<think>' in message.content` for a substring; `not in` negates. An undefined right-hand side gives false, but `none` raises a TypeError.",
    example: "{{ 'us' in 'user' }} {{ 3 not in [1, 2] }} {# → True True #}",
  }),
  keyword("not", {
    summary: "Negates a condition.",
    detail:
      "It binds more loosely than comparisons and tests, so `not x is defined` and `not a == b` negate the whole check. `x is not defined` and `a != b` say the same more readably.",
    versions: [
      {
        package: "@huggingface/jinja",
        since: "0.5.11",
        now: "An empty list or dict counts as false, as in Jinja2, so `not []` is true.",
        before: "`not` gives false for an empty list or dict, so `{% if not tools %}` is skipped when `tools` is an empty list.",
      },
    ],
    example: "{{ not [] }} {{ not 'text' }} {# → True False #}",
  }),
  keyword("and", {
    summary: "Truthy when both sides are truthy; like in Python, the result is one of the two operands.",
    detail:
      "The right side is not evaluated when the left side is falsy, so the left side can guard the right: `message.tool_calls is defined and message.tool_calls | length > 0`.",
    example: "{% if messages and add_generation_prompt %}ready{% endif %}",
  }),
  keyword("or", {
    summary: "Truthy when either side is truthy; the result is the first truthy operand, or else the last one.",
    detail:
      "`message.name or 'unknown'` supplies a fallback for an empty, `none` or missing value alike. The `default` filter is narrower: it replaces only undefined values unless told otherwise.",
    example: "{{ '' or 'fallback' }} {# → fallback #}",
  }),
  keyword("is", {
    summary: "Applies a test to the value on its left, as in `value is defined`.",
    detail:
      "Tests are named checks such as `defined`, `none`, `string` or `mapping`; this is not Python's identity operator (that is the `sameas` test). Negate with `is not`. A test argument follows the name, with or without parentheses: `n is divisibleby 3`.",
    example: "{{ 'hi' is string }} {{ 5 is not string }} {# → True True #}",
  }),
  keyword("if", {
    signature: "a if condition else b",
    summary: "Inline conditional that gives `a` when the condition is truthy and `b` otherwise.",
    detail:
      "The `else` part may be left out; a false condition then gives an undefined value, which prints as nothing. In a `for` tag a trailing `if` filters the items instead.",
    example: "{{ 'yes' if 3 > 2 else 'no' }} {# → yes #}",
  }),
  keyword("else", {
    signature: "a if condition else b",
    summary: "Introduces the value an inline `if` expression takes when its condition is false.",
    detail: "Conditions chain from left to right: `a if x else b if y else c`.",
    example: "{{ 'tools' if false else 'no tools' }} {# → no tools #}",
  }),
  keyword("recursive", {
    signature: "for item in sequence recursive",
    summary: "Lets a `for` loop call itself on nested data with `loop(children)`.",
    detail:
      "Rarely needed in chat templates; its main use is walking nested structures such as JSON-schema properties. `loop.depth` tells how deep the recursion currently is.",
    example:
      "{% for item in [1, [2, [3]]] recursive %}\n{%- if item is iterable %}({{ loop(item) }}){% else %}{{ item }}{% endif %}\n{%- endfor %} {# → 1(2(3)) #}",
    hf: false,
  }),
  keyword("true", {
    summary: "The boolean true value.",
    detail:
      "Printed directly it appears as `True`, Python's spelling; pipe it through `tojson` to get JSON's `true`. Lowercase is the Jinja convention and `True` is the same value.",
    example: "{{ true }} {{ true | tojson }} {# → True true #}",
  }),
  keyword("True", {
    summary: "The boolean true value in Python's spelling, identical to `true`.",
    detail: "Printed directly it appears as `True`; pipe it through `tojson` to get JSON's `true`.",
    example: "{{ True == true }} {# → True #}",
  }),
  keyword("false", {
    summary: "The boolean false value.",
    detail:
      "Printed directly it appears as `False`, Python's spelling; pipe it through `tojson` to get JSON's `false`. Lowercase is the Jinja convention and `False` is the same value.",
    example: "{{ false }} {{ false | tojson }} {# → False false #}",
  }),
  keyword("False", {
    summary: "The boolean false value in Python's spelling, identical to `false`.",
    detail: "Printed directly it appears as `False`; pipe it through `tojson` to get JSON's `false`.",
    example: "{{ False == false }} {# → True #}",
  }),
  keyword("none", {
    summary: "The null value: Python's None, and what a JSON null becomes.",
    detail:
      "Printed directly it appears as the text `None`, a common source of stray `None` in prompts, so check with `is none` or plain truthiness first. A variable that was never passed is undefined, not none: `x is none` is false for it. Since 4.42, transformers passes `tools` and `documents` as none when they are not given.",
    example: "{{ none }} {{ none is none }} {{ none | tojson }} {# → None True null #}",
  }),
  keyword("None", {
    summary: "The null value in Python's spelling, identical to `none`.",
    detail: "Printed directly it appears as the text `None`, so check with `is none` before printing an optional value.",
    example: "{{ None is none }} {# → True #}",
  }),
];

const OPERATORS: DocEntry[] = [
  operator("~", {
    summary: "Joins two values into one string, converting each side to text first.",
    detail:
      "Safer than `+` when one side may not be a string: `'Step ' ~ loop.index` works where `+` raises a TypeError. An undefined value becomes nothing, but `none` becomes the text `None`. It binds more tightly than `+` and `-`, so write `'n=' ~ (a + b)`.",
    example: "{{ 'Turn ' ~ 3 ~ ': ' ~ 'user' }} {# → Turn 3: user #}",
  }),
  operator("|", {
    signature: "value | filter(args)",
    summary: "Passes the value on its left through a filter.",
    detail:
      "Filters chain from left to right: `messages | map(attribute='role') | join(', ')`. A filter binds more tightly than any other operator, so `'a' ~ name | upper` uppercases `name` only; wrap the expression in parentheses to filter all of it.",
    example: "{{ '  Hello  ' | trim | upper }} {# → HELLO #}",
  }),
  operator(".", {
    signature: "object.name",
    summary: "Reads an attribute or a dict key, as in `message.role`.",
    detail:
      "On a dict, `message.role` means `message['role']`, except that real Python attributes win: `schema.items`, `d.keys`, `d.values` and `d.get` are dict methods, not your keys, so read such keys with `schema['items']`. A missing key gives an undefined value that prints as nothing. Going one level deeper on that undefined value raises an error.",
    example: "{{ {'role': 'user'}.role }} {{ {'items': 1}['items'] }} {# → user 1 #}",
  }),
  operator("[]", {
    signature: "object[key]",
    summary: "Reads a list item by index or a dict value by key; on its own, `[a, b]` builds a list.",
    detail:
      "Negative indexes count from the end, so `messages[-1]` is the last message. `d['items']` is the safe spelling for keys that clash with dict method names. An index out of range or a missing key gives an undefined value instead of an error.",
    example: "{{ ['a', 'b', 'c'][-1] }} {{ {'k': 1}['k'] }} {# → c 1 #}",
  }),
  operator("[:]", {
    signature: "sequence[start:stop:step]",
    summary: "Slices a list or string, returning the part from `start` up to but not including `stop`.",
    detail:
      "`messages[1:]` skips the first message (typically a system prompt handled separately), `messages[:-1]` drops the last one and `messages[::-1]` is the list reversed. Bounds may be left out, and bounds past the end are not an error.",
    example: "{{ 'abcdef'[1:4] }} {{ [1, 2, 3][::-1] }} {# → bcd [3, 2, 1] #}",
  }),
  operator("()", {
    summary: "Groups part of an expression, or calls a function, macro, method, filter or test with arguments.",
    detail:
      "Grouping is needed to apply a filter to a whole expression, as in `(a ~ b) | trim`, and to do arithmetic next to `~`. With a comma inside, `(a, b)` builds a tuple.",
    example: "{{ (1 + 2) * 3 }} {{ ('a' ~ 'b') | upper }} {# → 9 AB #}",
  }),
  operator("==", {
    summary: "Checks whether two values are equal.",
    detail:
      "It compares by value as Python does: two lists or dicts with the same contents are equal, `1 == 1.0` is true and `1 == '1'` is false. String comparison is case-sensitive, which matters for role checks. Use `is none` rather than `== none`.",
    example: "{{ 'user' == 'user' }} {{ 'User' == 'user' }} {# → True False #}",
  }),
  operator("!=", {
    summary: "Checks whether two values differ.",
    detail: "The opposite of `==`, with the same by-value, case-sensitive comparison.",
    example: "{{ 'user' != 'tool' }} {# → True #}",
  }),
  operator("<", {
    summary: "Checks whether the left value is smaller than the right one.",
    detail:
      "Works between numbers and, in Jinja2, between strings (alphabetically). Comparing a number with a string or with `none` raises a TypeError.",
    example: "{{ 2 < 3 }} {{ 3 < 3 }} {# → True False #}",
  }),
  operator("<=", {
    summary: "Checks whether the left value is smaller than or equal to the right one.",
    detail: "Comparing a number with a string or with `none` raises a TypeError.",
    example: "{{ 3 <= 3 }} {# → True #}",
  }),
  operator(">", {
    summary: "Checks whether the left value is greater than the right one.",
    detail:
      "Often seen as `messages | length > 1` or `loop.index0 > 0`; the filter is applied before the comparison. Comparing a number with a string or with `none` raises a TypeError.",
    example: "{{ [1, 2, 3] | length > 2 }} {# → True #}",
  }),
  operator(">=", {
    summary: "Checks whether the left value is greater than or equal to the right one.",
    detail: "Comparing a number with a string or with `none` raises a TypeError.",
    example: "{{ 2 >= 3 }} {# → False #}",
  }),
  operator("+", {
    summary: "Adds two numbers, or concatenates two strings or two lists.",
    detail:
      "Both sides must be of the same kind: `'a' + 1` raises a TypeError, and adding `none` or an undefined value fails too, which is how a message without `content` often breaks a template. Use `~` to build a string from mixed values. The sandbox blocks `items.append(item)`, so `items + [item]` is the way to append.",
    example: "{{ 1 + 2 }} {{ 'a' + 'b' }} {{ [1] + [2] }} {# → 3 ab [1, 2] #}",
  }),
  operator("-", {
    summary: "Subtracts one number from another, or negates a number when written in front of it.",
    detail:
      "Directly inside a delimiter the minus is whitespace control instead: `{{ -1 }}` prints -1, but `{{-1}}` strips the whitespace before the tag and prints 1.",
    example: "{{ 5 - 2 }} {{ -3 + 1 }} {# → 3 -2 #}",
  }),
  operator("*", {
    summary: "Multiplies two numbers.",
    detail:
      "In Jinja2 a string or list times an integer repeats it, so `'-' * 3` is `---`; @huggingface/jinja multiplies numbers only.",
    example: "{{ 4 * 2.5 }} {# → 10.0 #}",
  }),
  operator("/", {
    summary: "Divides two numbers and always gives a float.",
    detail: "Use `//` when you need a whole number. In Jinja2 dividing by zero raises a ZeroDivisionError and stops rendering.",
    example: "{{ 7 / 2 }} {{ 6 / 2 }} {# → 3.5 3.0 #}",
  }),
  operator("//", {
    summary: "Divides two numbers and rounds the result down to a whole number.",
    detail: "It rounds towards negative infinity, as in Python, so `-7 // 2` is -4.",
    versions: [
      {
        package: "@huggingface/jinja",
        since: "0.5.10",
        now: "The operator is supported.",
        before: "The operator is an error.",
      },
    ],
    example: "{{ 7 // 2 }} {{ -7 // 2 }} {# → 3 -4 #}",
  }),
  operator("%", {
    summary: "Gives the remainder of a division.",
    detail:
      "`loop.index0 % 2 == 0` is the usual way to check that user and assistant turns alternate. In Jinja2, with a string on the left it is Python's printf-style formatting, as in `'%s: %s' % (role, text)`; @huggingface/jinja supports numbers only.",
    example: "{{ 7 % 2 }} {{ 4 % 2 == 0 }} {# → 1 True #}",
  }),
  operator("**", {
    summary: "Raises the left number to the power of the right one.",
    detail:
      "Unlike Python, Jinja evaluates a chain of powers from left to right (`2 ** 3 ** 2` is 64) and applies a leading minus first (`-2 ** 2` is 4).",
    versions: [
      {
        package: "@huggingface/jinja",
        since: "0.5.10",
        now: "The operator is supported.",
        before: "The operator is an error.",
      },
    ],
    example: "{{ 2 ** 10 }} {# → 1024 #}",
  }),
  operator("=", {
    summary: "Assigns a value in a `set` tag and names a keyword argument in a call; it does not compare.",
    detail:
      "`{% set x = 1 %}` assigns and `tojson(indent=2)` passes a keyword argument. Comparison is `==`: writing `{% if role = 'user' %}` is a syntax error.",
    example: "{% set words = ['b', 'a'] %}{{ words | sort(reverse=true) | join(' ') }} {# → b a #}",
  }),
];

const FILTERS: DocEntry[] = [
  filter("trim", {
    signature: "trim(chars=None)",
    summary: "Removes whitespace from both ends of a string.",
    detail:
      "Templates apply it to `message.content` so that stray spaces and newlines do not end up next to special tokens. Pass `chars` to strip other characters instead of whitespace (Jinja2 only; @huggingface/jinja accepts no argument). A value that is not a string is converted to text first, so `none | trim` gives `None`.",
    example: "{{ '  hello  ' | trim }} {# → hello #}",
  }),
  filter("tojson", {
    signature: "tojson(ensure_ascii=False, indent=None, separators=None, sort_keys=False)",
    summary: "Serializes a value to a JSON string.",
    detail:
      "Use it whenever a dict or list goes into the prompt, such as tool schemas and tool-call arguments: printed directly they come out as Python text with single quotes, `True` and `None`, which is not JSON. Pass options by keyword, as in `tojson(indent=2)`.",
    versions: [
      {
        package: "transformers",
        since: "4.42.0",
        now: "transformers replaces Jinja's own filter with plain `json.dumps`: non-ASCII text is kept and `<`, `>`, `&` and `'` are not escaped. The first positional argument is `ensure_ascii`, not `indent`.",
        before: "Jinja's own filter runs: it sorts the keys, escapes non-ASCII text and those four characters, and takes `indent` as its only option.",
      },
      {
        package: "@huggingface/jinja",
        since: "0.5.4",
        now: "The options `ensure_ascii`, `separators` and `sort_keys` take effect.",
        before: "0.3.0 to 0.5.3 silently ignore every option but `indent`, and earlier ones have no `tojson`.",
      },
    ],
    example: "{{ {'city': 'Zürich', 'ok': true, 'n': none} | tojson }}\n{# → {\"city\": \"Zürich\", \"ok\": true, \"n\": null} #}",
    transformers: true,
  }),
  filter("length", {
    summary: "Gives the number of items in a list or dict, or of characters in a string.",
    detail:
      "An undefined value has length 0, but `none` raises a TypeError: since transformers 4.42, `tools | length` fails when no tools were passed, so check `{% if tools %}` first. Filters bind more tightly than comparisons, so `messages | length > 1` needs no parentheses. The lazy results of `selectattr` or `map` need `| list` before `| length`.",
    example: "{{ ['a', 'b'] | length }} {{ 'abc' | length }} {# → 2 3 #}",
  }),
  filter("count", {
    summary: "Gives the number of items in a list or dict, or of characters in a string; an alias of `length`.",
    detail: "`length` is the spelling that @huggingface/jinja also understands.",
    example: "{{ ['a', 'b'] | count }} {# → 2 #}",
    hf: false,
  }),
  filter("join", {
    signature: "join(d='', attribute=None)",
    summary: "Concatenates the items of a sequence into one string, with an optional separator between them.",
    detail:
      "Items are converted to text, so numbers are fine. In Jinja2, `attribute='role'` joins one field of each item; @huggingface/jinja ignores it, so write `map(attribute='role') | join(', ')` when both engines matter.",
    example: "{{ ['a', 'b', 'c'] | join(', ') }} {# → a, b, c #}",
  }),
  filter("list", {
    summary: "Converts any iterable into a list.",
    detail:
      "`selectattr`, `rejectattr`, `select`, `reject`, `map`, `unique` and `reverse` return lazy iterators in Jinja2: add `| list` before printing them, indexing them or taking their `length`. A string becomes a list of characters and a dict a list of its keys (Jinja2 only; @huggingface/jinja accepts lists).",
    example: "{{ range(3) | list }} {# → [0, 1, 2] #}",
  }),
  filter("string", {
    summary: "Converts a value to text.",
    detail:
      "A string is returned as it is; anything else goes through Python's `str()`, so lists and dicts come out with single quotes and `none` as `None`. Use `tojson` when the model should see JSON.",
    example: "{{ 42 | string + '!' }} {# → 42! #}",
  }),
  filter("int", {
    signature: "int(default=0, base=10)",
    summary: "Converts a value to an integer, giving a default of 0 when that is not possible.",
    detail:
      "Text that is not a number gives `default`, and so does `none`, but an undefined value raises an error. Floats and float-like strings are cut off towards zero, so `'3.7' | int` is 3.",
    versions: [
      {
        package: "Jinja2",
        since: "3.1.5",
        now: "Float-like text that is too large for a float, such as `'1e999'`, gives `default`.",
        before: "Such text raises an `OverflowError`.",
      },
    ],
    example: "{{ '42' | int + 1 }} {{ 'abc' | int }} {{ 3.9 | int }} {# → 43 0 3 #}",
  }),
  filter("float", {
    signature: "float(default=0.0)",
    summary: "Converts a value to a floating-point number, giving a default of 0.0 when that is not possible.",
    detail: "Text that is not a number gives `default`, and so does `none`, but an undefined value raises an error.",
    example: "{{ '1.5' | float }} {{ 'abc' | float }} {# → 1.5 0.0 #}",
  }),
  filter("default", {
    signature: "default(default_value='', boolean=False)",
    summary: "Gives a fallback when the value is undefined.",
    detail:
      "Only an undefined value triggers it: `none`, `''` and 0 pass through unless the second argument is true, as in `default('x', true)`. It is the usual way to make a template argument optional, as in `enable_thinking | default(true)`. It cannot rescue an attribute of a missing variable: `a.b | default('x')` still raises when `a` itself is undefined.",
    example: "{{ missing | default('fallback') }} {{ '' | default('fallback', true) }} {# → fallback fallback #}",
  }),
  filter("d", {
    signature: "d(default_value='', boolean=False)",
    summary: "Gives a fallback when the value is undefined; an alias of `default`.",
    detail:
      "Only an undefined value triggers it unless the second argument is true. `default` is the spelling that @huggingface/jinja also understands.",
    example: "{{ missing | d('fallback') }} {# → fallback #}",
    hf: false,
  }),
  filter("first", {
    summary: "Gives the first item of a sequence.",
    detail:
      "It also works on the lazy result of `selectattr`: `messages | selectattr('role', 'equalto', 'system') | first` finds the first system message. In Jinja2 an empty sequence gives an undefined value rather than an error, and a string gives its first character.",
    example: "{{ ['a', 'b', 'c'] | first }} {# → a #}",
  }),
  filter("last", {
    summary: "Gives the last item of a sequence.",
    detail:
      "In Jinja2 it needs a real list or string: `selectattr(...) | last` raises a TypeError because the lazy result cannot be reversed, so put `| list` in between. An empty list gives an undefined value.",
    example: "{{ ['a', 'b', 'c'] | last }} {# → c #}",
  }),
  filter("upper", {
    summary: "Converts a string to uppercase.",
    detail: "A value that is not a string is converted to text first.",
    example: "{{ 'user' | upper }} {# → USER #}",
  }),
  filter("lower", {
    summary: "Converts a string to lowercase.",
    detail: "Useful for comparing roles or flags without regard to case: `message.role | lower == 'user'`.",
    example: "{{ 'USER' | lower }} {# → user #}",
  }),
  filter("title", {
    summary: "Capitalizes the first letter of every word and lowercases the rest.",
    detail: "@huggingface/jinja 0.5 capitalizes the first letters but leaves the other letters as they are.",
    example: "{{ 'the user said' | title }} {# → The User Said #}",
  }),
  filter("capitalize", {
    summary: "Uppercases the first character of a string and lowercases the rest.",
    detail: "@huggingface/jinja 0.5 uppercases the first character but leaves the other letters as they are.",
    example: "{{ 'user' | capitalize }} {# → User #}",
  }),
  filter("replace", {
    signature: "replace(old, new, count=None)",
    summary: "Replaces every occurrence of a substring with another string.",
    detail: "Pass `count` to replace only the first few occurrences. The match is literal text, not a pattern.",
    example: "{{ 'a-b-c' | replace('-', '+') }} {# → a+b+c #}",
  }),
  filter("selectattr", {
    signature: "selectattr(attribute, test=None, *test_args)",
    summary: "Keeps the items whose attribute passes a test, or is truthy when no test is given.",
    detail:
      "`messages | selectattr('role', 'equalto', 'user')` keeps the user messages and `selectattr('tool_calls')` keeps the messages that have tool calls. In Jinja2 the result is a lazy iterator, so add `| list` before `length`, indexing or printing. @huggingface/jinja takes string arguments only and knows fewer tests.",
    example: "{{ [{'r': 'user'}, {'r': 'tool'}] | selectattr('r', 'equalto', 'user') | list | length }} {# → 1 #}",
  }),
  filter("rejectattr", {
    signature: "rejectattr(attribute, test=None, *test_args)",
    summary: "Drops the items whose attribute passes a test, or is truthy when no test is given.",
    detail:
      "The mirror image of `selectattr`: `messages | rejectattr('role', 'equalto', 'system')` is the conversation without system messages. In Jinja2 the result is a lazy iterator, so add `| list` before `length`, indexing or printing.",
    example: "{{ [{'r': 'user'}, {'r': 'tool'}] | rejectattr('r', 'equalto', 'user') | map(attribute='r') | join }} {# → tool #}",
  }),
  filter("select", {
    signature: "select(test=None, *test_args)",
    summary: "Keeps the items that pass a test, or the truthy items when no test is given.",
    detail: "It tests the items themselves, where `selectattr` tests one of their attributes. The result is a lazy iterator, so add `| list` before `length`, indexing or printing.",
    example: "{{ [1, 2, 3, 4] | select('odd') | list }} {# → [1, 3] #}",
    hf: false,
  }),
  filter("reject", {
    signature: "reject(test=None, *test_args)",
    summary: "Drops the items that pass a test, or the truthy items when no test is given.",
    detail:
      "The Llama 3.1 template uses it to leave one name out of a list: `builtin_tools | reject('equalto', 'code_interpreter') | join(', ')`. The result is a lazy iterator.",
    example: "{{ ['search', 'python'] | reject('equalto', 'python') | list }} {# → ['search'] #}",
    hf: false,
  }),
  filter("map", {
    signature: "map(filter_name, *args) or map(attribute='name', default=None)",
    summary: "Applies a filter to every item, or with `attribute=` takes one attribute out of every item.",
    detail:
      "`messages | map(attribute='role') | list` is the list of roles, and a dotted path such as `attribute='function.name'` reaches into nested dicts. The other form, `map('trim')` or `map('replace', 'a', 'b')`, runs a filter on each item and is not supported by @huggingface/jinja. In Jinja2 the result is a lazy iterator.",
    versions: [
      {
        package: "@huggingface/jinja",
        since: "0.5.2",
        now: "A dotted path such as `attribute='function.name'` reaches into nested dicts, as in Jinja2.",
        before: "0.3.0 to 0.5.1 look for a single key named `function.name`, so nested values are not found. Earlier ones have no `map`.",
      },
    ],
    example: "{{ [{'n': 'a'}, {'n': 'b'}] | map(attribute='n') | join(',') }} {# → a,b #}",
  }),
  filter("items", {
    summary: "Gives the (key, value) pairs of a dict, ready to unpack in a `for` loop.",
    detail:
      "Unlike the `.items()` method it accepts an undefined value and then gives no pairs, but `none` raises a TypeError. It also sidesteps the problem that `d.items` may be confused with a key named `items`.",
    example: "{% for key, value in {'a': 1, 'b': 2} | items %}{{ key }}={{ value }} {% endfor %} {# → a=1 b=2 #}",
  }),
  filter("dictsort", {
    signature: "dictsort(case_sensitive=False, by='key', reverse=False)",
    summary: "Gives the (key, value) pairs of a dict sorted by key, or by value with `by='value'`.",
    detail: "Use it when the order of keys must not depend on how the caller built the dict, for example to keep prompts stable.",
    example: "{% for key, value in {'b': 1, 'a': 2} | dictsort %}{{ key }}={{ value }} {% endfor %} {# → a=2 b=1 #}",
  }),
  filter("unique", {
    signature: "unique(case_sensitive=False, attribute=None)",
    summary: "Removes duplicate items, keeping the first occurrence of each.",
    detail:
      "In Jinja2 strings are compared without regard to case unless `case_sensitive=true`, and the result is a lazy iterator. @huggingface/jinja takes no arguments and compares case-sensitively.",
    example: "{{ ['user', 'tool', 'user'] | unique | join(' ') }} {# → user tool #}",
  }),
  filter("sort", {
    signature: "sort(reverse=False, case_sensitive=False, attribute=None)",
    summary: "Gives a sorted list of the items.",
    detail:
      "Strings sort without regard to case unless `case_sensitive=true`, and `attribute='name'` sorts dicts by one of their keys. Mixing numbers and strings in one list raises an error.",
    example: "{{ [3, 1, 2] | sort | join(' ') }} {{ ['b', 'A', 'c'] | sort | join(' ') }} {# → 1 2 3 A b c #}",
  }),
  filter("reverse", {
    summary: "Reverses a string, or gives the items of a sequence in reverse order.",
    detail:
      "In Jinja2 the result for a list is an iterator: fine in a `for` loop, but add `| list` to index or print it. `messages | reverse` and `messages[::-1]` are the usual ways to walk a conversation backwards, for example to find the last user message.",
    example: "{{ [1, 2, 3] | reverse | list }} {# → [3, 2, 1] #}",
  }),
  filter("indent", {
    signature: "indent(width=4, first=False, blank=False)",
    summary: "Indents every line of a string, except the first line and blank lines unless asked.",
    detail:
      "Typically combined with `tojson(indent=2)` to nest pretty-printed JSON inside a larger block. `width` may also be a string to put in front of each line.",
    example: "{{ tools[0] | tojson(indent=2) | indent(4) }}",
  }),
  filter("safe", {
    summary: "Marks a string as safe HTML so that autoescaping leaves it alone.",
    detail:
      "Chat templates render with autoescaping off, so it changes nothing here. It is a harmless leftover from templates written for web pages.",
    example: "{{ '<|im_start|>' | safe }} {# → <|im_start|> #}",
  }),
  filter("e", {
    summary: "Replaces `&`, `<`, `>`, `'` and `\"` with HTML entities; an alias of `escape`.",
    detail:
      "Chat templates render with autoescaping off, so nothing is escaped unless you ask for it. You rarely should: the model would see `&lt;` where the text had `<`.",
    example: "{{ '<b>' | e }} {# → &lt;b&gt; #}",
    hf: false,
  }),
  filter("escape", {
    summary: "Replaces `&`, `<`, `>`, `'` and `\"` with HTML entities.",
    detail:
      "Chat templates render with autoescaping off, so nothing is escaped unless you ask for it. You rarely should: the model would see `&lt;` where the text had `<`.",
    example: "{{ '<b>' | escape }} {# → &lt;b&gt; #}",
    hf: false,
  }),
  filter("abs", {
    summary: "Gives the absolute value of a number.",
    example: "{{ -3 | abs }} {# → 3 #}",
  }),
  filter("round", {
    signature: "round(precision=0, method='common')",
    summary: "Rounds a number to a given number of decimal places.",
    detail:
      "A rounded float is still a float (`2.0`); add `| int` for a whole number. `method` can be `'ceil'` or `'floor'`, and with the default method an exact half goes to the nearest even digit, so `2.5 | round` is 2.0.",
    example: "{{ 2.567 | round(2) }} {{ 2.5 | round | int }} {# → 2.57 2 #}",
    hf: false,
  }),
  filter("sum", {
    signature: "sum(attribute=None, start=0)",
    summary: "Adds up the numbers in a sequence.",
    detail: "`attribute='n'` adds up one field of each item, and an empty sequence gives `start`.",
    example: "{{ [1, 2, 3] | sum }} {{ [{'n': 1}, {'n': 2}] | sum(attribute='n') }} {# → 6 3 #}",
    hf: false,
  }),
  filter("min", {
    signature: "min(case_sensitive=False, attribute=None)",
    summary: "Gives the smallest item of a sequence.",
    detail: "An empty sequence gives an undefined value, and `attribute='n'` compares items by one of their fields.",
    example: "{{ [3, 1, 2] | min }} {# → 1 #}",
    hf: false,
  }),
  filter("max", {
    signature: "max(case_sensitive=False, attribute=None)",
    summary: "Gives the largest item of a sequence.",
    detail: "An empty sequence gives an undefined value, and `attribute='n'` compares items by one of their fields.",
    example: "{{ [3, 1, 2] | max }} {# → 3 #}",
    hf: false,
  }),
  filter("batch", {
    signature: "batch(linecount, fill_with=None)",
    summary: "Splits a sequence into consecutive lists of a given size.",
    detail: "The last list is shorter unless `fill_with` supplies a value to pad it with.",
    example: "{{ [1, 2, 3, 4, 5] | batch(2) | list }} {# → [[1, 2], [3, 4], [5]] #}",
    hf: false,
  }),
  filter("slice", {
    signature: "slice(slices, fill_with=None)",
    summary: "Splits a sequence into a given number of lists of roughly equal size.",
    detail: "Not to be confused with `sequence[start:stop]`: `slice(2)` makes two columns, it does not cut out a part.",
    example: "{{ [1, 2, 3, 4, 5] | slice(2) | list }} {# → [[1, 2, 3], [4, 5]] #}",
    hf: false,
  }),
  filter("groupby", {
    signature: "groupby(attribute, default=None, case_sensitive=False)",
    summary: "Groups items by an attribute and gives (value, items) pairs sorted by that value.",
    detail:
      "The groups come out sorted by the attribute's value, not in conversation order, and all items with the same value land in one group. It therefore cannot merge runs of consecutive messages from the same role.",
    example:
      "{% for role, group in [{'r': 'user'}, {'r': 'tool'}, {'r': 'user'}] | groupby('r') %}\n{{- role }}:{{ group | length }} {% endfor %} {# → tool:1 user:2 #}",
    hf: false,
  }),
  filter("attr", {
    signature: "attr(name)",
    summary: "Reads a real attribute of an object, never a dict key.",
    detail:
      "Messages and tools are dicts, so it finds nothing on them: `message | attr('role')` is undefined. Write `message.role` or `message['role']` instead.",
    example: "{{ {'role': 'user'} | attr('role') is defined }} {# → False #}",
    hf: false,
  }),
  filter("wordcount", {
    summary: "Counts the words in a string.",
    example: "{{ 'hello big world' | wordcount }} {# → 3 #}",
    hf: false,
  }),
  filter("striptags", {
    summary: "Removes HTML and XML tags and collapses runs of whitespace into single spaces.",
    detail:
      "It strips anything in angle brackets, including markers such as `<think>`, and turns entities like `&amp;` back into characters. Line breaks are lost too, since all whitespace is collapsed.",
    example: "{{ '<think>hm</think>  <b>Hello</b>' | striptags }} {# → hm Hello #}",
    hf: false,
  }),
  filter("truncate", {
    signature: "truncate(length=255, killwords=False, end='...', leeway=None)",
    summary: "Shortens a string to at most a given length, ending it with `...` when something was cut.",
    detail:
      "By default it cuts at a word boundary and leaves a string alone when it is over the limit by 5 characters or fewer (the `leeway`). Pass true as the second argument to cut in the middle of a word.",
    example: "{{ 'The quick brown fox jumps over' | truncate(15) }} {# → The quick... #}",
    hf: false,
  }),
  filter("center", {
    signature: "center(width=80)",
    summary: "Centers a string in a field of the given width by padding it with spaces on both sides.",
    example: "[{{ 'ab' | center(6) }}] {# → [  ab  ] #}",
    hf: false,
  }),
  filter("format", {
    signature: "format(*args, **kwargs)",
    summary: "Fills the printf-style placeholders of a string, such as `%s` and `%d`, with the given values.",
    detail:
      "This is Python's `%` formatting, not `str.format`: a string with `{}` placeholders raises a TypeError. For `{}` placeholders call the method instead: `'{} tools'.format(n)`.",
    example: "{{ '%s has %d tools' | format('agent', 2) }} {# → agent has 2 tools #}",
    hf: false,
  }),
  filter("pprint", {
    summary: "Formats a value with Python's pretty-printer, for debugging.",
    detail:
      "Handy for looking at what `messages` or `tools` really contain while writing a template. The output is Python notation, not JSON, so use `tojson(indent=2)` for anything the model should read.",
    example: "{{ {'role': 'user'} | pprint }} {# → {'role': 'user'} #}",
    hf: false,
  }),
  filter("filesizeformat", {
    signature: "filesizeformat(binary=False)",
    summary: "Formats a number of bytes as a readable size such as `1.2 MB`.",
    example: "{{ 1234567 | filesizeformat }} {# → 1.2 MB #}",
    hf: false,
  }),
  filter("forceescape", {
    summary: "Replaces HTML special characters with entities, even in a string already marked as safe.",
    detail: "Like `escape`, it has no place in a prompt: the model would see `&lt;` where the text had `<`.",
    example: "{{ '<b>' | forceescape }} {# → &lt;b&gt; #}",
    hf: false,
  }),
  filter("random", {
    summary: "Picks a random item from a sequence.",
    detail: "It makes the same conversation render differently from one call to the next, which breaks caching and reproducible tests.",
    example: "{{ ['only choice'] | random }} {# → only choice #}",
    hf: false,
  }),
  filter("urlencode", {
    summary: "Percent-encodes a string for use in a URL, or encodes a dict as a query string.",
    example: "{{ 'a b&c' | urlencode }} {# → a%20b%26c #}",
    hf: false,
  }),
  filter("urlize", {
    signature: "urlize(trim_url_limit=None, nofollow=False, target=None, rel=None, extra_schemes=None)",
    summary: "Turns URLs in plain text into HTML links.",
    detail: "A leftover from templates for web pages: it would put `<a href=...>` markup into the prompt.",
    example: "{{ 'see https://example.com' | urlize }}",
    hf: false,
  }),
  filter("wordwrap", {
    signature: "wordwrap(width=79, break_long_words=True, wrapstring=None, break_on_hyphens=True)",
    summary: "Wraps a string into lines of at most the given width.",
    example: "{{ 'hello world foo' | wordwrap(11) | replace('\\n', ' / ') }} {# → hello world / foo #}",
    hf: false,
  }),
  filter("xmlattr", {
    signature: "xmlattr(autospace=True)",
    summary: "Renders a dict as XML attributes, skipping keys whose value is none or undefined.",
    example: "<tool{{ {'name': 'search', 'id': none} | xmlattr }}> {# → <tool name=\"search\"> #}",
    hf: false,
  }),
];

const TESTS: DocEntry[] = [
  test("defined", {
    summary: "True when the variable or attribute exists, even if its value is none or empty.",
    detail:
      "The standard way to make a template argument optional: `{% if enable_thinking is defined and enable_thinking %}`. It works on missing keys too (`message.tool_calls is defined`), but the parent must exist: `a.b is defined` raises when `a` is undefined. Since 4.42, transformers always defines `tools` and `documents`, so check them with `{% if tools %}`.",
    example: "{{ missing is defined }} {{ none is defined }} {# → False True #}",
  }),
  test("undefined", {
    summary: "True when the variable or attribute does not exist; the opposite of `defined`.",
    detail: "`x is undefined` and `x is not defined` mean the same.",
    example: "{{ missing is undefined }} {{ none is undefined }} {# → True False #}",
  }),
  test("none", {
    summary: "True when the value is none, which is what a JSON null becomes.",
    detail:
      "It is false for an undefined variable or a missing key, which is a different state. For message fields use `{% if message.content %}`, which is safe for both. `tools is none` does work since transformers 4.42, which passes `tools` as none when absent.",
    versions: [
      {
        package: "transformers",
        since: "5.23.0",
        now: "Message keys whose value is None are removed before rendering, so `message.content is none` is false for a message sent with `content: null`.",
        before: "The key is kept, so `message.content is none` is true for that message.",
      },
    ],
    example: "{{ none is none }} {{ missing is none }} {{ '' is none }} {# → True False False #}",
  }),
  test("string", {
    summary: "True when the value is a string.",
    detail:
      "The usual way to tell plain-text content from a list of content parts: `{% if message.content is string %}`. Templates also use it to see whether tool-call `arguments` arrived as a JSON string or as a dict that still needs `tojson`.",
    example: "{{ 'hi' is string }} {{ ['hi'] is string }} {# → True False #}",
  }),
  test("mapping", {
    summary: "True when the value is a dict.",
    detail:
      "Used to recognize dict-shaped values, such as tool-call `arguments` or a content part, before reading keys from them. Check `is string` and `is mapping` before `is iterable`, because strings and dicts are iterable too.",
    example: "{{ {'a': 1} is mapping }} {{ [1] is mapping }} {# → True False #}",
  }),
  test("iterable", {
    summary: "True when the value can be looped over: lists, tuples, strings, dicts and lazy iterators.",
    detail:
      "Strings are iterable, so `content is iterable` alone does not prove that content is a list of parts; rule out `is string` first. In Jinja2 an undefined value also counts as iterable, since it loops zero times, while `none` does not.",
    example: "{{ ['x'] is iterable }} {{ 'x' is iterable }} {{ 5 is iterable }} {# → True True False #}",
  }),
  test("sequence", {
    summary: "True for values that have a length and can be indexed: lists, tuples, strings and also dicts.",
    detail:
      "Like `iterable` it is true for strings and dicts, and in Jinja2 for undefined values as well, so rule out `string` and `mapping` first to detect a real list. It is false for the lazy results of `selectattr` or `map`.",
    example: "{{ [1] is sequence }} {{ 'abc' is sequence }} {{ 5 is sequence }} {# → True True False #}",
  }),
  test("number", {
    summary: "True for integers and floats.",
    detail:
      "In Jinja2 booleans count as numbers too (`true is number` is true), although `true is integer` is false. A numeric string such as `'3'` is not a number.",
    example: "{{ 1 is number }} {{ 1.5 is number }} {{ '1' is number }} {# → True True False #}",
  }),
  test("integer", {
    summary: "True for whole numbers, but not for booleans or for floats such as 1.0.",
    example: "{{ 1 is integer }} {{ 1.0 is integer }} {{ true is integer }} {# → True False False #}",
  }),
  test("float", {
    summary: "True for floating-point numbers, but not for integers.",
    example: "{{ 1.5 is float }} {{ 1 is float }} {# → True False #}",
    hf: false,
  }),
  test("boolean", {
    summary: "True when the value is exactly true or false.",
    detail:
      "Stricter than truthiness: 1, `'yes'` and a non-empty list are truthy but not boolean. Templates that print tool schemas by hand use it to write booleans differently from numbers and strings.",
    example: "{{ true is boolean }} {{ 1 is boolean }} {# → True False #}",
  }),
  test("true", {
    summary: "True only for the boolean value true, not for other truthy values.",
    detail: "`x is true` is stricter than `{% if x %}`: 1, `'true'` and non-empty lists do not pass it.",
    example: "{{ true is true }} {{ 1 is true }} {# → True False #}",
  }),
  test("false", {
    summary: "True only for the boolean value false, not for other falsy values.",
    detail:
      "An undefined or none value is not false. That is why Qwen3's `enable_thinking is defined and enable_thinking is false` fires only when the caller explicitly passed `enable_thinking=False`.",
    example: "{{ false is false }} {{ 0 is false }} {{ none is false }} {# → True False False #}",
  }),
  test("callable", {
    summary: "True when the value can be called, such as a macro, a method or a function like `raise_exception`.",
    detail: "Rare in chat templates; `strftime_now is defined` is the usual way to check that a helper exists.",
    example: "{{ raise_exception is callable }} {{ messages is callable }} {# → True False #}",
  }),
  test("sameas", {
    signature: "sameas(other)",
    summary: "True when both sides are the very same object, like Python's `is`.",
    detail:
      "`x is sameas true` is an older spelling of `x is true`. Two separate lists with equal contents are not the same object, so compare values with `==`.",
    example: "{{ true is sameas true }} {{ [] is sameas [] }} {# → True False #}",
    hf: false,
  }),
  test("in", {
    signature: "in(sequence)",
    summary: "True when the value is contained in the given sequence; the test form of the `in` operator.",
    detail:
      "It exists so that filters taking a test by name can use it: `messages | selectattr('role', 'in', ['user', 'system'])`. In a plain condition write `x in y`.",
    example: "{{ [{'r': 'user'}, {'r': 'tool'}] | selectattr('r', 'in', ['user']) | list | length }} {# → 1 #}",
    hf: false,
  }),
  test("eq", {
    signature: "eq(other)",
    summary: "True when the value equals the argument; the test form of `==`.",
    detail:
      "Also spelled `equalto` or `==`. It exists for filters that take a test by name, as in `selectattr('role', 'eq', 'user')`; in a plain condition write `==`. @huggingface/jinja accepts it only inside `selectattr` and `rejectattr`, not after `is`.",
    example: "{{ [{'r': 'user'}, {'r': 'tool'}] | selectattr('r', 'eq', 'user') | list | length }} {# → 1 #}",
  }),
  test("equalto", {
    signature: "equalto(other)",
    summary: "True when the value equals the argument; the test form of `==`.",
    detail:
      "Also spelled `eq` or `==`. It is the spelling most chat templates use in `selectattr('role', 'equalto', 'user')`; in a plain condition write `==`. @huggingface/jinja accepts it only inside `selectattr` and `rejectattr`, not after `is`.",
    example: "{{ messages | selectattr('role', 'equalto', 'user') | list | length }}",
  }),
  test("ne", {
    signature: "ne(other)",
    summary: "True when the value differs from the argument; the test form of `!=`.",
    detail: "Also spelled `!=`, as in `selectattr('role', '!=', 'system')`.",
    example: "{{ ['user', 'system'] | select('ne', 'system') | list }} {# → ['user'] #}",
    hf: false,
  }),
  test("lt", {
    signature: "lt(other)",
    summary: "True when the value is less than the argument; the test form of `<`.",
    detail: "Also spelled `lessthan` or `<`.",
    example: "{{ [1, 5, 10] | select('lt', 5) | list }} {# → [1] #}",
    hf: false,
  }),
  test("lessthan", {
    signature: "lessthan(other)",
    summary: "True when the value is less than the argument; an alias of `lt`.",
    example: "{{ 3 is lessthan 5 }} {# → True #}",
    hf: false,
  }),
  test("gt", {
    signature: "gt(other)",
    summary: "True when the value is greater than the argument; the test form of `>`.",
    detail: "Also spelled `greaterthan` or `>`.",
    example: "{{ [1, 5, 10] | select('gt', 5) | list }} {# → [10] #}",
    hf: false,
  }),
  test("greaterthan", {
    signature: "greaterthan(other)",
    summary: "True when the value is greater than the argument; an alias of `gt`.",
    example: "{{ 3 is greaterthan 5 }} {# → False #}",
    hf: false,
  }),
  test("le", {
    signature: "le(other)",
    summary: "True when the value is less than or equal to the argument; the test form of `<=`.",
    example: "{{ [1, 5, 10] | select('le', 5) | list }} {# → [1, 5] #}",
    hf: false,
  }),
  test("ge", {
    signature: "ge(other)",
    summary: "True when the value is greater than or equal to the argument; the test form of `>=`.",
    example: "{{ [1, 5, 10] | select('ge', 5) | list }} {# → [5, 10] #}",
    hf: false,
  }),
  test("odd", {
    summary: "True when the number is odd.",
    detail: "`loop.index0 is odd` picks every second turn, one way to check that user and assistant messages alternate.",
    example: "{{ 3 is odd }} {{ 4 is odd }} {# → True False #}",
  }),
  test("even", {
    summary: "True when the number is even.",
    detail: "`loop.index0 is even` picks every second turn, starting with the first.",
    example: "{{ 4 is even }} {{ 3 is even }} {# → True False #}",
  }),
  test("divisibleby", {
    signature: "divisibleby(num)",
    summary: "True when the number can be divided by the argument without a remainder.",
    detail:
      "An argument written without parentheses is a single value only: `n is divisibleby 1 + 1` is read as `(n is divisibleby 1) + 1`. `n % 3 == 0` says the same and also works in @huggingface/jinja.",
    example: "{{ 9 is divisibleby 3 }} {{ 9 is divisibleby(2) }} {# → True False #}",
    hf: false,
  }),
  test("lower", {
    summary: "True when the string is all lowercase.",
    detail: "In Jinja2 a string without any letters, such as `'123'`, is neither lower nor upper.",
    example: "{{ 'user' is lower }} {{ 'User' is lower }} {# → True False #}",
  }),
  test("upper", {
    summary: "True when the string is all uppercase.",
    detail: "In Jinja2 a string without any letters, such as `'123'`, is neither lower nor upper.",
    example: "{{ 'USER' is upper }} {{ 'User' is upper }} {# → True False #}",
  }),
  test("filter", {
    summary: "True when a filter with the given name exists in this Jinja environment.",
    detail: "Lets a template adapt to the Jinja setup it runs in, which chat templates almost never need.",
    example: "{{ 'tojson' is filter }} {{ 'nope' is filter }} {# → True False #}",
    hf: false,
  }),
  test("test", {
    summary: "True when a test with the given name exists in this Jinja environment.",
    example: "{{ 'defined' is test }} {{ 'nope' is test }} {# → True False #}",
    hf: false,
  }),
  test("escaped", {
    summary: "True when the value is a string already marked as safe HTML.",
    detail: "Irrelevant in chat templates, which render with autoescaping off.",
    example: "{{ 'text' is escaped }} {# → False #}",
    hf: false,
  }),
];

const GLOBALS: DocEntry[] = [
  global("range", {
    signature: "range([start,] stop[, step])",
    summary: "Gives the integers from `start` (0 by default) up to, but not including, `stop`.",
    detail:
      "`range(messages | length)` loops by index, which helps when a template has to look at neighbouring messages. In Jinja2, printing it shows `range(0, 3)`, so add `| list` to see the numbers. The sandbox refuses ranges of more than 100000 items.",
    example: "{% for i in range(3) %}{{ i }}{% endfor %} {{ range(1, 8, 3) | list }} {# → 012 [1, 4, 7] #}",
  }),
  global("namespace", {
    signature: "namespace(name=value, ...)",
    summary: "Creates an object whose attributes can be reassigned with `{% set ns.name = value %}`.",
    detail:
      "It exists because `{% set %}` inside a `for` loop does not leak out: the loop body is its own scope and the assignment is forgotten on the next iteration. Attributes of a namespace created outside the loop keep their value, which is why templates track flags and counters as `ns.x`.",
    versions: [
      {
        package: "transformers",
        since: "5.22.2",
        now: "Setting an attribute whose name starts with an underscore, such as `ns._x`, raises a `SecurityError`.",
        before: "Setting `ns._x` raises no error, but reading it back gives an undefined value.",
      },
    ],
    example:
      "{% set ns = namespace(count=0) %}\n{% for n in [1, 2, 3] %}{% set ns.count = ns.count + n %}{% endfor %}\n{{ ns.count }} {# → 6 #}",
  }),
  global("dict", {
    signature: "dict(mapping=None, **items)",
    summary: "Builds a dict from keyword arguments, or copies a dict and adds keys to the copy.",
    detail:
      "Dicts cannot be modified in the sandbox, so `dict(old, key=value)` is the way to get an updated copy. A literal such as `{'role': 'user'}` is the more common spelling.",
    versions: [
      {
        package: "transformers",
        since: "5.22.2",
        now: "It is a restricted stand-in for Python's `dict` that supports only this call and `dict.fromkeys(keys, value)`.",
        before: "It is Python's own `dict`, so a call such as `dict.get(message, 'name')` works too.",
      },
    ],
    example: "{{ dict({'role': 'user'}, content='Hi') | tojson }} {# → {\"role\": \"user\", \"content\": \"Hi\"} #}",
    hf: false,
  }),
  global("raise_exception", {
    signature: "raise_exception(message)",
    summary: "Stops rendering and reports the given message as an error.",
    detail:
      "Templates call it to reject conversations the model was not trained for, such as a system message in the wrong place or roles that do not alternate. In transformers it surfaces as a `jinja2.exceptions.TemplateError` raised by `apply_chat_template`. It is written inside `{{ }}` although it never prints anything.",
    example:
      "{% if messages[0].role == 'tool' %}\n    {{- raise_exception('A conversation cannot start with a tool message.') }}\n{%- endif %}",
    transformers: true,
  }),
  global("strftime_now", {
    signature: "strftime_now(format)",
    summary: "Gives the current date and time, formatted with a Python `strftime` pattern.",
    detail:
      "Templates use it to put today's date into the system prompt: `strftime_now('%d %b %Y')` gives text like `08 Dec 2026`. It reads the clock of the machine that renders the template, so the same conversation renders differently from day to day, which defeats prompt caching and exact-match tests.",
    versions: [
      {
        package: "transformers",
        since: "4.45.0",
        now: "transformers defines it for every template.",
        before: "It is undefined, so calling it fails. Templates that must work there check `strftime_now is defined` first.",
      },
      {
        package: "@huggingface/jinja",
        since: "0.5.0",
        now: "The function is available.",
        before: "It is undefined, so calling it fails.",
      },
    ],
    example: "{{ strftime_now('%Y-%m-%d') }}",
    transformers: true,
  }),
  global("lipsum", {
    signature: "lipsum(n=5, html=True, min=20, max=100)",
    summary: "Generates paragraphs of random lorem ipsum filler text.",
    detail: "A leftover from Jinja's web-page origins with no use in a chat template; its output differs on every render.",
    example: "{{ lipsum(n=1, html=false) | wordcount > 0 }} {# → True #}",
    hf: false,
  }),
  global("cycler", {
    signature: "cycler(*items)",
    summary: "Creates an object that steps through the given values each time its `next()` method is called.",
    detail: "`.current` reads the value without advancing and `.reset()` starts over. Unlike `loop.cycle` it is not tied to one loop.",
    example: "{% set role = cycler('user', 'assistant') %}{{ role.next() }} {{ role.next() }} {{ role.next() }} {# → user assistant user #}",
    hf: false,
  }),
  global("joiner", {
    signature: "joiner(sep=', ')",
    summary: "Creates a function that returns nothing on its first call and the separator on every later call.",
    detail: "Put the call in front of each item to get separators between items but not before the first one.",
    example: "{% set comma = joiner(', ') %}{% for x in ['a', 'b', 'c'] %}{{ comma() }}{{ x }}{% endfor %} {# → a, b, c #}",
    hf: false,
  }),
  global("caller", {
    signature: "caller()",
    summary: "Inside a macro that was invoked with a `call` block, renders the body of that block.",
    detail:
      "It exists only while the macro runs through `{% call %}`; in a plain `{{ macro() }}` call it is undefined. Arguments passed to `caller(x)` arrive in the block when it is opened as `{% call(x) macro() %}`.",
    example:
      "{% macro each(items) %}{% for item in items %}{{ caller(item) }}{% endfor %}{% endmacro %}\n{% call(item) each(['a', 'b']) %}[{{ item }}]{% endcall %} {# → [a][b] #}",
  }),
];

const VARIABLES: DocEntry[] = [
  variable("messages", {
    summary: "The conversation: a list of message dicts, each with a `role` and usually a `content`.",
    detail:
      "It is the first argument of `apply_chat_template`. Roles are typically `system`, `user`, `assistant` and `tool`, and content is a string or a list of typed parts. Most templates loop over it, and many look at `messages[0]` first to pull out a system prompt.",
    example: "{% for message in messages %}\n{{ message.role }}: {{ message.content }}\n{% endfor %}",
  }),
  variable("tools", {
    summary: "The tools the model may call, as a list of JSON-schema function definitions, or none.",
    detail:
      "Check it with `{% if tools %}`, which is safe whether it is none, undefined or an empty list, rather than with `is defined`. Print each tool with `tojson`.",
    versions: [
      {
        package: "transformers",
        since: "4.42.0",
        now: "It is always defined, and none when no tools were passed. A Python function is turned into a dict with `type` set to `'function'` and a `function` dict that holds `name`, `description` and `parameters`.",
        before: "4.39 to 4.41 pass it on unchanged as an ordinary template argument, undefined when not given. Earlier ones cannot pass it to the template.",
      },
    ],
    example: "{% for tool in tools or [] %}\n{{ tool | tojson }}\n{% endfor %}",
  }),
  variable("documents", {
    summary: "Documents for retrieval-augmented generation, as a list of dicts, or none.",
    detail:
      "transformers recommends dicts with `title` and `text` keys but does not enforce a shape, and only templates written for retrieval read the variable at all.",
    versions: [
      {
        package: "transformers",
        since: "4.42.0",
        now: "Like `tools`, it is always defined, and none when not passed.",
        before: "4.39 to 4.41 pass it on as an ordinary template argument, undefined when not given. Earlier ones cannot pass it to the template.",
      },
    ],
    example: "{% for doc in documents or [] %}\n{{ doc.title }}: {{ doc.text }}\n{% endfor %}",
  }),
  variable("add_generation_prompt", {
    summary: "Boolean that asks the template to end with the opening of an assistant turn.",
    detail:
      "Set it when the model should answer next: the template appends the assistant header, such as `<|im_start|>assistant\\n`, so that generation starts a reply instead of continuing the user's text. Leave it false when formatting finished conversations for training. It is always defined and false by default.",
    example: "{% if add_generation_prompt %}\n    {{- '<|im_start|>assistant\\n' }}\n{%- endif %}",
  }),
  variable("bos_token", {
    summary: "The tokenizer's beginning-of-sequence token as text, such as `<s>` or `<|begin_of_text|>`.",
    detail:
      "Many templates print it first. If you render to text and then tokenize that text with the default `add_special_tokens=True`, the tokenizer adds its own BOS and the prompt starts with two, which can quietly degrade the model's output; tokenize with `add_special_tokens=False` or let `apply_chat_template` tokenize. The variable is undefined when the tokenizer has no BOS token.",
    example: "{{ bos_token }}{% for message in messages %}[{{ message.role }}]{% endfor %}",
  }),
  variable("eos_token", {
    summary: "The tokenizer's end-of-sequence token as text, such as `</s>` or `<|im_end|>`.",
    detail:
      "Templates print it where a turn ends, usually after each assistant message, so that the model learns where to stop. Which turns get it depends on how the model was trained, so keep the placement of the original template.",
    example: "{{ messages[-2].content + eos_token }}",
  }),
  variable("pad_token", {
    summary: "The tokenizer's padding token as text.",
    detail:
      "It is passed like the other special tokens, but templates hardly ever use it, because padding is added after rendering. It is undefined when the tokenizer has no padding token.",
    example: "{{ pad_token is defined }}",
  }),
  variable("unk_token", {
    summary: "The tokenizer's unknown-word token as text, such as `<unk>`.",
    detail: "It is passed like the other special tokens, but templates hardly ever use it. It is undefined when the tokenizer has none.",
    example: "{{ unk_token is defined }}",
  }),
  variable("enable_thinking", {
    summary: "Optional flag that some templates read to switch the model's reasoning on or off.",
    detail:
      "transformers does not set it: it reaches the template only when the caller passes `apply_chat_template(..., enable_thinking=False)`, so a template must cope with it being undefined, and most treat that as true. Qwen3 adds an empty `<think></think>` block to the generation prompt when it is false, and SmolLM3 switches its system prompt between `/think` and `/no_think`.",
    example:
      "{% if enable_thinking is defined and enable_thinking is false %}\n    {{- '<think>\\n\\n</think>\\n\\n' }}\n{%- endif %}",
  }),
  variable("reasoning_effort", {
    summary: "Optional string that some templates read to set how much the model should reason.",
    detail:
      "A template argument that the caller passes, not something transformers provides. The gpt-oss template writes it into the system message as `Reasoning: medium` and uses `medium` when it is not passed.",
    example: "Reasoning: {{ reasoning_effort | default('medium') }}",
  }),
  variable("date_string", {
    summary: "Optional date text that some templates print as today's date in the system prompt.",
    detail:
      "The Llama 3.1 and 3.2 templates print it as `Today Date: ...`. When it is not passed, 3.1 falls back to the fixed `26 Jul 2024` and 3.2 to `strftime_now('%d %b %Y')`. Pass it yourself when prompts have to be reproducible.",
    example: "Today Date: {{ date_string | default('26 Jul 2024') }}",
  }),
  variable("tools_in_user_message", {
    summary: "Optional flag of the Llama 3.1 and 3.2 templates that puts tool definitions into the first user message.",
    detail:
      "These templates set it to true when the caller does not pass it. With false, the tool definitions go into the system message instead.",
    example: "{% if tools_in_user_message is not defined %}{% set tools_in_user_message = true %}{% endif %}",
  }),
  variable("builtin_tools", {
    summary: "Optional list naming tools the model knows natively, as opposed to tools described by a JSON schema.",
    detail:
      "The Llama 3.1 template lists the names on a `Tools:` line of the system prompt and formats calls to them differently from other tool calls. The gpt-oss template accepts `browser` and `python`. It is a template argument, undefined unless the caller passes it.",
    example: "{% if builtin_tools is defined %}Tools: {{ builtin_tools | join(', ') }}{% endif %}",
  }),
  variable("custom_tools", {
    summary: "Alternative name for `tools` that the Llama 3.1 and 3.2 templates accept.",
    detail: "When it is defined, these templates use it in place of `tools`.",
    example: "{% if custom_tools is defined %}{% set tools = custom_tools %}{% endif %}",
  }),
  variable("xml_tools", {
    summary: "Optional tool list of the SmolLM3 template, for tools called with JSON inside `<tool_call>` tags.",
    detail:
      "The template lists these tools in the system prompt inside `<tools>` tags. When the regular `tools` argument is given, it is used as `xml_tools`.",
    example: "{% if xml_tools or tools %}Tools are listed in the system prompt.{% endif %}",
  }),
  variable("python_tools", {
    summary: "Optional tool list of the SmolLM3 template, for tools the model calls as Python functions in code.",
    detail: "The template lists these tools in the system prompt and tells the model to write its calls as Python code between `<code>` tags.",
    example: "{% if python_tools %}Python tools are listed in the system prompt.{% endif %}",
  }),
];

const LOOP: DocEntry[] = [
  loop("loop", {
    summary: "Special variable available inside every `for` loop, describing the current iteration.",
    detail:
      "It exists only inside the loop body. In nested loops it refers to the innermost loop, so save the outer one first with `{% set outer = loop %}`. In a `recursive` loop, calling `loop(children)` renders the body again for nested items.",
    example: "{% for x in ['a', 'b'] %}{{ loop.index }}/{{ loop.length }} {% endfor %} {# → 1/2 2/2 #}",
  }),
  loop("index", {
    signature: "loop.index",
    summary: "The number of the current iteration, counting from 1.",
    detail:
      "Most chat templates want `loop.index0` instead, because `messages[loop.index0]` is the current message. When the `for` tag has an `if` filter, only the items that pass are counted.",
    example: "{% for x in ['a', 'b', 'c'] %}{{ loop.index }}{% endfor %} {# → 123 #}",
  }),
  loop("index0", {
    signature: "loop.index0",
    summary: "The number of the current iteration, counting from 0.",
    detail:
      "`loop.index0 == 0` identifies the first message and `loop.index0 % 2` tells user turns from assistant turns in a strictly alternating chat. Beware of `messages[loop.index0 - 1]` on the first iteration: index -1 is the last message, not a missing one.",
    example: "{% for x in ['a', 'b', 'c'] %}{{ loop.index0 }}{% endfor %} {# → 012 #}",
  }),
  loop("first", {
    signature: "loop.first",
    summary: "True on the first iteration of the loop.",
    detail: "Used to print something once at the start, such as the BOS token or a system prompt merged into the first user turn.",
    example: "{% for x in ['a', 'b', 'c'] %}{% if loop.first %}<s>{% endif %}{{ x }}{% endfor %} {# → <s>abc #}",
  }),
  loop("last", {
    signature: "loop.last",
    summary: "True on the last iteration of the loop.",
    detail: "Used to treat the final message differently, for example to leave out the end-of-turn token or to put separators between items only.",
    example: "{% for x in ['a', 'b', 'c'] %}{{ x }}{% if not loop.last %}, {% endif %}{% endfor %} {# → a, b, c #}",
  }),
  loop("length", {
    signature: "loop.length",
    summary: "The total number of items the loop goes through.",
    detail: "When the `for` tag has an `if` filter, only the items that pass are counted.",
    example: "{% for x in ['a', 'b', 'c'] %}{{ loop.index }}/{{ loop.length }} {% endfor %} {# → 1/3 2/3 3/3 #}",
  }),
  loop("revindex", {
    signature: "loop.revindex",
    summary: "The number of iterations left, counting this one; it is 1 on the last iteration.",
    example: "{% for x in ['a', 'b', 'c'] %}{{ loop.revindex }}{% endfor %} {# → 321 #}",
  }),
  loop("revindex0", {
    signature: "loop.revindex0",
    summary: "The number of iterations left after this one; it is 0 on the last iteration.",
    detail: "`loop.revindex0 < 2` is one way to single out the last two messages.",
    example: "{% for x in ['a', 'b', 'c'] %}{{ loop.revindex0 }}{% endfor %} {# → 210 #}",
  }),
  loop("previtem", {
    signature: "loop.previtem",
    summary: "The item of the previous iteration; undefined on the first iteration.",
    detail:
      "Convenient for checking that roles alternate: `loop.previtem is defined and loop.previtem.role == message.role`. Keep the `is defined` guard, or use `not loop.first`: in Jinja2, reading an attribute of the missing first value raises `there is no previous item`.",
    example: "{% for x in ['a', 'b', 'c'] %}{{ loop.previtem | default('-') }}{{ x }} {% endfor %} {# → -a ab bc #}",
  }),
  loop("nextitem", {
    signature: "loop.nextitem",
    summary: "The item of the next iteration; undefined on the last iteration.",
    detail:
      "Lets a template look ahead, for example to see whether tool results follow an assistant message. Guard it with `is defined` or `not loop.last` before reading its attributes.",
    example: "{% for x in ['a', 'b', 'c'] %}{{ x }}{{ loop.nextitem | default('-') }} {% endfor %} {# → ab bc c- #}",
  }),
  loop("cycle", {
    signature: "loop.cycle(*values)",
    summary: "Gives one of the given values in turn, picked by the iteration number.",
    detail: "`['user', 'assistant'][loop.index0 % 2]` does the same and also works in @huggingface/jinja.",
    example: "{% for x in [1, 2, 3] %}{{ loop.cycle('user', 'assistant') }} {% endfor %} {# → user assistant user #}",
    hf: false,
  }),
  loop("depth", {
    signature: "loop.depth",
    summary: "The nesting level of a recursive loop, counting from 1.",
    detail:
      "It is always 1 unless a `recursive` loop calls `loop(...)` on nested items. An ordinary `for` loop inside another one does not increase it.",
    example:
      "{% for item in ['a', ['b']] recursive %}\n{%- if item is string %}{{ item }}{{ loop.depth }} {% else %}{{ loop(item) }}{% endif %}\n{%- endfor %} {# → a1 b2 #}",
    hf: false,
  }),
  loop("depth0", {
    signature: "loop.depth0",
    summary: "The nesting level of a recursive loop, counting from 0.",
    detail: "It is always 0 unless a `recursive` loop calls `loop(...)` on nested items.",
    example:
      "{% for item in ['a', ['b']] recursive %}\n{%- if item is string %}{{ item }}{{ loop.depth0 }} {% else %}{{ loop(item) }}{% endif %}\n{%- endfor %} {# → a0 b1 #}",
    hf: false,
  }),
  loop("changed", {
    signature: "loop.changed(*values)",
    summary: "True when the given value differs from the one passed on the previous iteration.",
    detail: "It is true on the first iteration. Handy for printing a header only when the role changes from one message to the next.",
    example:
      "{% for role in ['user', 'user', 'tool'] %}{% if loop.changed(role) %}{{ role }} {% endif %}{% endfor %} {# → user tool #}",
    hf: false,
  }),
];

const METHODS: DocEntry[] = [
  method("strip", {
    signature: "str.strip(chars=None)",
    summary: "Gives the string without leading and trailing whitespace, or without the given characters.",
    detail:
      "`message.content.strip()` does what `message.content | trim` does, but the method raises when content is none, missing or a list of parts, where the filter converts to text first. @huggingface/jinja ignores the `chars` argument and always strips whitespace.",
    example: "{{ '  hello  '.strip() }} {# → hello #}",
  }),
  method("lstrip", {
    signature: "str.lstrip(chars=None)",
    summary: "Gives the string without leading whitespace, or without the given leading characters.",
    detail:
      "Reasoning templates use `content.lstrip('\\n')` to drop the blank lines a model leaves after `</think>`. @huggingface/jinja ignores the `chars` argument and always strips whitespace.",
    example: "{{ '\\n\\nAnswer'.lstrip('\\n') }} {# → Answer #}",
  }),
  method("rstrip", {
    signature: "str.rstrip(chars=None)",
    summary: "Gives the string without trailing whitespace, or without the given trailing characters.",
    detail: "@huggingface/jinja ignores the `chars` argument and always strips whitespace.",
    example: "{{ 'text\\n\\n'.rstrip('\\n') ~ '<eos>' }} {# → text<eos> #}",
  }),
  method("split", {
    signature: "str.split(sep=None, maxsplit=-1)",
    summary: "Splits a string into a list at every separator, or at runs of whitespace when none is given.",
    detail:
      "Reasoning templates use it to separate thinking from the answer: `content.split('</think>')[-1]` keeps what follows the last closing tag. Take a part with `[0]`, `[-1]`, `| first` or `| last`.",
    example: "{{ '<think>hm</think>Hello'.split('</think>')[-1] }} {# → Hello #}",
  }),
  method("rsplit", {
    signature: "str.rsplit(sep=None, maxsplit=-1)",
    summary: "Splits a string like `split`, but counts `maxsplit` from the right-hand end.",
    detail: "`text.rsplit(sep, 1)` cuts at the last separator only.",
    example: "{{ 'key=a=b'.rsplit('=', 1) | last }} {# → b #}",
    hf: false,
  }),
  method("startswith", {
    signature: "str.startswith(prefix)",
    summary: "True when the string begins with the given prefix.",
    detail:
      "Qwen-style templates use it to recognize user messages that carry tool results: `content.startswith('<tool_response>')`. It raises when the value is not a string, so check `is string` first if content may be a list.",
    example: "{{ '<think>hm'.startswith('<think>') }} {# → True #}",
  }),
  method("endswith", {
    signature: "str.endswith(suffix)",
    summary: "True when the string ends with the given suffix.",
    detail: "It raises when the value is not a string, so check `is string` first if content may be a list.",
    example: "{{ 'done</tool_response>'.endswith('</tool_response>') }} {# → True #}",
  }),
  method("replace", {
    signature: "str.replace(old, new, count=-1)",
    summary: "Gives the string with every occurrence of a substring replaced by another string.",
    detail: "It does the same as the `replace` filter, but raises when the value is not a string.",
    example: "{{ 'a-b-c'.replace('-', '+') }} {# → a+b+c #}",
  }),
  method("upper", {
    signature: "str.upper()",
    summary: "Gives the string in uppercase.",
    detail: "The `upper` filter does the same and also accepts values that are not strings.",
    example: "{{ 'user'.upper() }} {# → USER #}",
  }),
  method("lower", {
    signature: "str.lower()",
    summary: "Gives the string in lowercase.",
    detail: "The `lower` filter does the same and also accepts values that are not strings.",
    example: "{{ 'USER'.lower() }} {# → user #}",
  }),
  method("title", {
    signature: "str.title()",
    summary: "Gives the string with the first letter of every word capitalized and the rest lowercased.",
    detail: "@huggingface/jinja 0.5 capitalizes the first letters but leaves the other letters as they are.",
    example: "{{ 'the user said'.title() }} {# → The User Said #}",
  }),
  method("capitalize", {
    signature: "str.capitalize()",
    summary: "Gives the string with its first character uppercased and the rest lowercased.",
    detail: "Seen in templates that print the role as a label. @huggingface/jinja 0.5 leaves the letters after the first as they are.",
    example: "{{ 'user'.capitalize() }} {# → User #}",
  }),
  method("join", {
    signature: "separator.join(strings)",
    summary: "Called on a separator string, joins a list of strings with that separator between them.",
    detail:
      "The Python spelling of the `join` filter: `', '.join(names)` equals `names | join(', ')`. The method requires every item to be a string, while the filter converts items itself and also works in @huggingface/jinja.",
    example: "{{ ', '.join(['a', 'b']) }} {# → a, b #}",
    hf: false,
  }),
  method("format", {
    signature: "str.format(*args, **kwargs)",
    summary: "Fills the `{}` placeholders of a string with the given values, like Python's `str.format`.",
    detail:
      "The sandbox runs it through a restricted formatter, so placeholders cannot reach private attributes. The `format` filter is a different thing: it fills `%s` placeholders.",
    example: "{{ '{} said: {}'.format('user', 'hi') }} {# → user said: hi #}",
    hf: false,
  }),
  method("items", {
    signature: "dict.items()",
    summary: "Gives the (key, value) pairs of a dict, usually unpacked in a `for` loop.",
    detail:
      "The standard way to walk tool parameters: `{% for name, spec in tool.function.parameters.properties.items() %}`. If the dict has a key that is itself called `items`, as JSON-schema arrays do, `d.items` is still this method; read the key with `d['items']`.",
    example: "{% for name, type in {'city': 'string'}.items() %}{{ name }}: {{ type }}{% endfor %} {# → city: string #}",
  }),
  method("keys", {
    signature: "dict.keys()",
    summary: "Gives the keys of a dict.",
    detail: "In Jinja2, printing it shows `dict_keys([...])`, so add `| list` for a plain list. To check for one key, `'name' in d` is simpler.",
    example: "{{ {'a': 1, 'b': 2}.keys() | join(', ') }} {# → a, b #}",
  }),
  method("values", {
    signature: "dict.values()",
    summary: "Gives the values of a dict.",
    detail: "In Jinja2, printing it shows `dict_values([...])`, so add `| list` for a plain list.",
    example: "{{ {'a': 1, 'b': 2}.values() | join(', ') }} {# → 1, 2 #}",
  }),
  method("get", {
    signature: "dict.get(key, default=None)",
    summary: "Gives the value for a key, or a default when the key is missing.",
    detail:
      "Unlike `d.key`, a missing key gives `none` rather than an undefined value, so the result prints as `None` and always passes `is defined`. Pass a second argument to choose the fallback: `message.get('name', '')`.",
    example: "{{ {'role': 'user'}.get('name', 'anonymous') }} {# → anonymous #}",
  }),
  method("append", {
    signature: "list.append(item)",
    summary: "Python's way of adding an item to a list in place, which chat templates are not allowed to use.",
    detail:
      "transformers renders in an `ImmutableSandboxedEnvironment`, where it raises a `SecurityError`. Build a new list instead and keep it in a namespace: `{% set ns.items = ns.items + [item] %}`.",
    example: "{% set items = [] %}{{ items.append('x') }}",
    hf: false,
  }),
  method("pop", {
    signature: "list.pop(index=-1) or dict.pop(key)",
    summary: "Python's way of removing an item in place and returning it.",
    detail:
      "Read the item with `items[-1]` and keep the rest with a slice such as `items[:-1]`.",
    versions: [
      {
        package: "Jinja2",
        since: "3.1.5",
        now: "The immutable sandbox that transformers uses raises a `SecurityError` for `pop` on a list as well as on a dict.",
        before: "Only `pop` on a dict raises it; on a list it works and removes the item. transformers accepts these Jinja2 versions up to 5.22.1.",
      },
    ],
    example: "{% set items = ['a', 'b'] %}{{ items.pop() }}",
    hf: false,
  }),
  method("update", {
    signature: "dict.update(other)",
    summary: "Python's way of merging keys into a dict in place, which chat templates are not allowed to use.",
    detail:
      "The immutable sandbox that transformers uses raises a `SecurityError` for it. Make an updated copy instead: `{% set d = dict(d, key=value) %}`.",
    example: "{% set d = {} %}{{ d.update({'a': 1}) }}",
    hf: false,
  }),
];

const MESSAGE_FIELDS: DocEntry[] = [
  message("role", {
    summary: "Who wrote the message: usually `system`, `user`, `assistant` or `tool`.",
    detail:
      "Templates branch on it to choose the right header tokens, and many call `raise_exception` for a role they do not know. The comparison is case-sensitive.",
    example: "{% for message in messages %}<|{{ message.role }}|>{% endfor %}",
  }),
  message("content", {
    summary: "The body of the message: a string, or a list of typed parts such as `{'type': 'text', 'text': '...'}`.",
    detail:
      "Templates written for text often assume a string and break on the list form, so robust ones check `message.content is string` first. An assistant message that only makes tool calls may have empty content or none at all, so guard with `{% if message.content %}` before concatenating.",
    versions: [
      {
        package: "transformers",
        since: "5.23.0",
        now: "Message keys whose value is None are removed before rendering, so a message sent with `content: null` has no `content` key.",
        before: "The template receives the None, and printing it writes the text `None` into the prompt.",
      },
    ],
    example:
      "{% if messages[0].content %}\n    {{- messages[0].content if messages[0].content is string else messages[0].content[0].text }}\n{%- endif %}",
  }),
  message("tool_calls", {
    summary: "On an assistant message, the list of tool calls the model made.",
    detail:
      "Each entry looks like `{'type': 'function', 'id': ..., 'function': {'name': ..., 'arguments': {...}}}`. Ordinary messages do not have the key, so guard with `{% if message.tool_calls %}`, which is safe whether it is missing, none or empty.",
    example: "{% for call in messages[2].tool_calls or [] %}{{ call.function.name }}{% endfor %}",
  }),
  message("tool_call_id", {
    summary: "On a tool message, the `id` of the tool call that this result answers.",
    detail: "It lets a model that made several calls at once match results to calls. Many templates ignore it and rely on the order of the messages.",
    example: "{{ messages[3].tool_call_id }}",
  }),
  message("name", {
    summary: "On a tool message, the name of the tool that produced the result; in a function dict, the function's name.",
    detail: "Other messages may carry it as an optional speaker name, which few templates print.",
    example: "{{ messages[3].name }}: {{ messages[3].content }}",
  }),
  message("reasoning_content", {
    summary: "On an assistant message, the model's reasoning text, kept apart from the final answer.",
    detail:
      "Templates for reasoning models wrap it in their thinking tags, such as `<think>...</think>`, in front of `content`, often only for the turns after the last user message.",
    versions: [
      {
        package: "transformers",
        since: "5.21.0",
        now: "Before rendering, the first of `reasoning_content`, `thinking` and `reasoning` that has a value is copied to `reasoning_content`, and to `thinking` if the message has none of its own.",
        before: "Messages are passed unchanged, so a template that reads `reasoning_content` sees nothing when the caller sent `reasoning` or `thinking`.",
      },
      {
        package: "vLLM",
        since: "0.22.0",
        now: "Its chat server gives the template both `reasoning` and `reasoning_content`, whichever of the two the client sent.",
        before: "0.16.0 to 0.21.0 ignore `reasoning_content` from the client, 0.11.1 to 0.15.1 accept both names, and earlier ones drop the reasoning.",
      },
    ],
    example: "{% if messages[2].reasoning_content %}<think>{{ messages[2].reasoning_content }}</think>{% endif %}",
  }),
  message("thinking", {
    summary: "On an assistant message, the model's reasoning text under the name that some templates read.",
    detail:
      "The gpt-oss template reads `message.thinking`, where most others read `message.reasoning_content`.",
    versions: [
      {
        package: "transformers",
        since: "5.21.0",
        now: "When a message has no `thinking` of its own, it is filled in before rendering from `reasoning_content` or, failing that, `reasoning`.",
        before: "Messages are passed unchanged, so a template that reads `thinking` sees nothing when the caller sent `reasoning_content` or `reasoning`.",
      },
    ],
    example: "{% if messages[2].thinking %}<think>{{ messages[2].thinking }}</think>{% endif %}",
  }),
  message("type", {
    summary: "In a content part, the kind of part, such as `text` or `image`; in a tool or tool call, `function`.",
    detail:
      "Templates loop over the parts of `message.content` and branch on it, printing text parts and a placeholder token for images or audio. Inside a tool's JSON schema, `type` is the data type of a parameter instead.",
    example: "{% for part in messages[5].content %}{% if part.type == 'text' %}{{ part.text }}{% endif %}{% endfor %}",
  }),
  message("text", {
    summary: "In a content part of type `text`, the text itself.",
    detail: "A message whose content is a list of parts has its text here rather than in `message.content` directly.",
    example: "{{ messages[5].content[0].text }}",
  }),
  message("function", {
    summary: "In a tool definition or a tool call, the dict that holds the function's details.",
    detail:
      "In a tool definition it has `name`, `description` and `parameters` (a JSON schema); in a tool call it has `name` and `arguments`. Some templates also accept flattened tool calls and start with `{% if tool_call.function %}{% set tool_call = tool_call.function %}{% endif %}`.",
    example: "{{ tools[0].function.name }}: {{ tools[0].function.description }}",
  }),
  message("description", {
    summary: "In a tool definition, the text that tells the model what the function or parameter is for.",
    detail: "For a Python function passed as a tool, transformers (4.42 and later) takes it from the docstring and raises an error without one. A schema written by hand may lack it, so templates that print tools themselves should check it first.",
    example: "{{ tools[0].function.description }}",
  }),
  message("parameters", {
    summary: "In a tool definition, the JSON schema of the function's arguments.",
    detail:
      "It is a dict with `type: 'object'`, a `properties` dict that maps each argument name to its schema, and a `required` list. Templates either print it whole with `tojson` or walk `parameters.properties.items()` to write their own format.",
    example: "{% for name, spec in tools[0].function.parameters.properties.items() %}{{ name }}: {{ spec.type }}{% endfor %}",
  }),
  message("arguments", {
    summary: "In a tool call, the arguments the model passed, as a dict or sometimes as a JSON string.",
    detail:
      "transformers expects a dict, while OpenAI-style APIs deliver a JSON-encoded string, so careful templates handle both: print a string as it is and pass a dict through `tojson`. A dict printed without `tojson` comes out with Python's single quotes, which is not what the model was trained on.",
    example:
      "{% set args = messages[2].tool_calls[0].function.arguments %}\n{{ args if args is string else args | tojson }}",
  }),
  message("id", {
    summary: "In a tool call, an identifier that the matching tool message repeats as `tool_call_id`.",
    detail: "Only some templates print it; others pair calls and results by position.",
    example: "{{ messages[2].tool_calls[0].id }}",
  }),
];

export const DOCS: DocEntry[] = [
  ...DELIMITERS,
  ...STATEMENTS,
  ...VARIABLES,
  ...MESSAGE_FIELDS,
  ...LOOP,
  ...OPERATORS,
  ...KEYWORDS,
  ...FILTERS,
  ...TESTS,
  ...GLOBALS,
  ...METHODS,
];

/** Section titles and one-line intros for the Reference panel, in display order. */
export const DOC_SECTIONS: { category: DocCategory; title: string; intro: string }[] = [
  {
    category: "delimiter",
    title: "Delimiters and whitespace control",
    intro: "The markers that separate template code from literal text, and the - and + signs that decide what happens to the whitespace around them.",
  },
  {
    category: "statement",
    title: "Statements",
    intro: "Tags written as {% ... %} that control what is rendered: conditions, loops, assignments and macros.",
  },
  {
    category: "variable",
    title: "Template variables",
    intro: "What apply_chat_template passes to every template, plus optional arguments that well-known templates read.",
  },
  {
    category: "message",
    title: "Message fields",
    intro: "The conventional keys of messages, content parts, tools and tool calls.",
  },
  {
    category: "loop",
    title: "The loop variable",
    intro: "Attributes of the special loop variable that exists inside every for loop.",
  },
  {
    category: "operator",
    title: "Operators",
    intro: "Symbols for joining strings, reading attributes and items, comparing and doing arithmetic.",
  },
  {
    category: "keyword",
    title: "Expression keywords",
    intro: "Words used inside expressions: logic, membership, inline conditions and the constants true, false and none.",
  },
  {
    category: "filter",
    title: "Filters",
    intro: "Functions applied with a pipe, as in value | filter, to transform a value.",
  },
  {
    category: "test",
    title: "Tests",
    intro: "Named checks used after is, as in value is defined, and as arguments to selectattr and select.",
  },
  {
    category: "global",
    title: "Global functions",
    intro: "Functions that can be called anywhere in a template, including the ones transformers adds.",
  },
  {
    category: "method",
    title: "Python methods",
    intro: "Methods of Python strings, dicts and lists that templates call directly; the sandbox blocks ones that modify data, such as `append`.",
  },
];
