import type { RenderContext } from "../engines/types";

export interface LessonCheck {
  /** Short label shown when this check fails, e.g. "with no system message". */
  label: string;
  context: RenderContext;
  target: string;
}

export interface Lesson {
  id: string;
  title: string;
  /** One sentence shown in the lesson list. */
  summary: string;
  /** Markdown shown above the exercise: the concept, with small fenced `jinja` examples. */
  body: string;
  /** What the learner must do, in one or two sentences. */
  task: string;
  /** The template the learner starts from. It renders without error but does not produce `target`. */
  starter: string;
  /** A reference solution. */
  solution: string;
  /** Inputs the learner sees: messages, tools, add_generation_prompt, bos_token, eos_token, … */
  context: RenderContext;
  /** Expected output for `context`. Equals what `solution` renders. */
  target: string;
  /** Progressive hints, most gentle first. */
  hints: string[];
  /** Extra hidden inputs so a hard-coded answer does not pass. */
  checks: LessonCheck[];
}

/*
 * Escaping in this file: bodies and templates are ordinary template literals, so
 * a Jinja `'\n'` is written `\\n` and a Markdown backtick is written `\``.
 * Targets are plain string literals in which `\n` is a real line break.
 */

// ---------------------------------------------------------------------------
// 1. The messages loop
// ---------------------------------------------------------------------------

const messagesLoop: Lesson = {
  id: "messages-loop",
  title: "The messages loop",
  summary: "Loop over the conversation and print each message's role and content.",
  body: `A chat template is a small program written in Jinja, a template language. It receives the conversation as a list called \`messages\` and produces one string: the exact text the model will read. Each message is a dictionary with a \`role\` (such as \`user\` or \`assistant\`) and a \`content\`.

Jinja has two kinds of tags. \`{{ ... }}\` is an expression tag: it evaluates what is inside and writes the result to the output. \`{% ... %}\` is a statement tag: it controls what happens, like \`for\` and \`if\`, and writes nothing itself. Everything outside tags is copied to the output unchanged.

\`\`\`jinja
{% for message in messages %}
{{ message.role }} said: {{ message.content }}
{% endfor %}
\`\`\`

A \`for\` loop repeats its body once per item and is closed by \`{% endfor %}\`. Inside it, \`message.role\` reads the \`role\` key of the current message. \`message['role']\` does the same, and you will see both spellings in real templates.

One thing to know now: transformers configures Jinja so that the line break right after a \`{% ... %}\` tag is removed. That is why the \`for\` and \`endfor\` lines above add no empty lines to the output. The line break after \`{{ message.content }}\` is ordinary text, so it is kept. Lesson 3 covers whitespace in detail.`,
  task: "Print every message on its own line as `role: content`. The starter prints only the first message; replace it with a loop over `messages`.",
  starter: `{{ messages[0].role }}: {{ messages[0].content }}`,
  solution: `{% for message in messages %}
{{ message.role }}: {{ message.content }}
{% endfor %}`,
  context: {
    messages: [
      { role: "user", content: "What is a chat template?" },
      { role: "assistant", content: "A program that turns a list of messages into the text a model reads." },
      { role: "user", content: "Thanks!" },
    ],
  },
  target:
    "user: What is a chat template?\n" +
    "assistant: A program that turns a list of messages into the text a model reads.\n" +
    "user: Thanks!\n",
  hints: [
    "Put one line between `{% for message in messages %}` and `{% endfor %}`. That line is written once per message.",
    "Inside the loop, the current message is called `message`, so use it instead of `messages[0]`.",
    "The loop body is the single line `{{ message.role }}: {{ message.content }}`. Keep the line break after it: it is what ends each output line.",
  ],
  checks: [
    {
      label: "with a single message",
      context: { messages: [{ role: "user", content: "Hello" }] },
      target: "user: Hello\n",
    },
    {
      label: "with a system message first",
      context: {
        messages: [
          { role: "system", content: "Answer in one word." },
          { role: "user", content: "What is the capital of France?" },
          { role: "assistant", content: "Paris" },
          { role: "user", content: "And of Norway?" },
        ],
      },
      target:
        "system: Answer in one word.\n" +
        "user: What is the capital of France?\n" +
        "assistant: Paris\n" +
        "user: And of Norway?\n",
    },
  ],
};

// ---------------------------------------------------------------------------
// 2. Roles and special tokens
// ---------------------------------------------------------------------------

const specialTokens: Lesson = {
  id: "roles-and-special-tokens",
  title: "Roles and special tokens",
  summary: "Wrap each turn in the special tokens the model was trained on, starting with the BOS token.",
  body: `A model does not see a list of messages. It sees one sequence of tokens, and it learned where a turn starts and ends from special tokens: reserved strings such as \`<|im_start|>\` that the tokenizer turns into a single token each. A chat template has to reproduce the training format exactly, down to every line break. If it does not, the model reads text unlike anything it was trained on.

A widely used format is ChatML. One turn looks like this:

\`\`\`
<|im_start|>user
Hello!<|im_end|>
\`\`\`

\`<|im_start|>\` opens the turn and is followed by the role and a line break. Then comes the content, then \`<|im_end|>\` and another line break before the next turn.

Many models also expect a BOS (beginning of sequence) token at the very start of the prompt. Which string that is depends on the model, so transformers passes the tokenizer's special tokens to the template as variables: \`bos_token\`, \`eos_token\` and so on. Write \`{{ bos_token }}\` instead of typing the token yourself.

There are two ways to write fixed text. Text outside tags is copied as it is, including its line breaks. Or you build a string inside an expression: string literals go in quotes, \`+\` joins strings, and \`'\\n'\` is a line break.

\`\`\`jinja
{{ '<|im_start|>' + message.role + '\\n' }}
\`\`\`

This writes the same thing as typing \`<|im_start|>{{ message.role }}\` and pressing Enter. The exercise can be solved either way.`,
  task: "Start the output with the BOS token. Then write each message as a ChatML turn: `<|im_start|>`, the role, a line break, the content, `<|im_end|>` and a line break.",
  starter: `{% for message in messages %}
{{ message.role }}: {{ message.content }}
{% endfor %}`,
  solution: `{{ bos_token }}{% for message in messages %}
<|im_start|>{{ message.role }}
{{ message.content }}<|im_end|>
{% endfor %}`,
  context: {
    messages: [
      { role: "system", content: "You are a helpful assistant." },
      { role: "user", content: "Name a prime number." },
      { role: "assistant", content: "7" },
    ],
    bos_token: "<s>",
    eos_token: "<|im_end|>",
  },
  target:
    "<s><|im_start|>system\n" +
    "You are a helpful assistant.<|im_end|>\n" +
    "<|im_start|>user\n" +
    "Name a prime number.<|im_end|>\n" +
    "<|im_start|>assistant\n" +
    "7<|im_end|>\n",
  hints: [
    "`{{ bos_token }}` belongs before the loop, so that it is written once and not once per message.",
    "A line break typed after `{{ bos_token }}` is copied to the output. Keep `{% for message in messages %}` on the same line, directly after it.",
    "The loop body is two lines: `<|im_start|>{{ message.role }}` and `{{ message.content }}<|im_end|>`.",
  ],
  checks: [
    {
      label: "with a different BOS token",
      context: {
        messages: [
          { role: "user", content: "Hi" },
          { role: "assistant", content: "Hello! How can I help?" },
          { role: "user", content: "Tell me a joke." },
        ],
        bos_token: "<|startoftext|>",
        eos_token: "<|im_end|>",
      },
      target:
        "<|startoftext|><|im_start|>user\n" +
        "Hi<|im_end|>\n" +
        "<|im_start|>assistant\n" +
        "Hello! How can I help?<|im_end|>\n" +
        "<|im_start|>user\n" +
        "Tell me a joke.<|im_end|>\n",
    },
    {
      label: "with a single message",
      context: {
        messages: [{ role: "user", content: "Ping" }],
        bos_token: "<s>",
        eos_token: "<|im_end|>",
      },
      target: "<s><|im_start|>user\nPing<|im_end|>\n",
    },
  ],
};

// ---------------------------------------------------------------------------
// 3. Whitespace control
// ---------------------------------------------------------------------------

const whitespaceControl: Lesson = {
  id: "whitespace-control",
  title: "Whitespace control",
  summary: "Keep the template indented and readable without leaking spaces and line breaks into the prompt.",
  body: `Templates are easier to read when they are indented and have one tag per line. But text outside tags is copied to the output, and that includes the indentation and line breaks you added for readability. Chat formats are exact, so a stray space or line break is a bug.

Jinja's tool for this is a minus sign inside the tag delimiter. \`{%-\` or \`{{-\` removes all whitespace (spaces, tabs and line breaks) directly before the tag. \`-%}\` or \`-}}\` removes all whitespace directly after it.

\`\`\`jinja
{%- for message in messages %}
    {{- message.content }}
{%- endfor %}
\`\`\`

This writes the contents back to back, with nothing between them: each \`-\` removes the line break and indentation that precede its tag.

transformers also turns on two Jinja options, \`trim_blocks=True\` and \`lstrip_blocks=True\`. \`trim_blocks\` removes the first line break after a \`{% ... %}\` tag. \`lstrip_blocks\` removes the spaces and tabs in front of a \`{% ... %}\` tag when the tag is the first thing on its line. Both apply to statement tags, not to expression tags: they do nothing for \`{{ ... }}\`, so the indentation before an expression and the line break after it still end up in the output.

The minus sign only removes whitespace written in the template. It never touches the values being printed: a message whose content starts with spaces keeps them. And because \`-\` also removes line breaks you wanted, intended line breaks are usually written as \`'\\n'\` inside a string, where nothing strips them. The common habit in chat templates is to put \`-\` on the left of every tag and write every intended line break as \`'\\n'\`.`,
  task: "The starter is laid out for reading, and its output has extra line breaks and indentation. Add `-` to the tags so the output matches the target, without removing the indentation from the template.",
  starter: `{{ bos_token }}
{% for message in messages %}
    {{ '<|im_start|>' + message.role + '\\n' }}
    {{ message.content + '<|im_end|>\\n' }}
{% endfor %}`,
  solution: `{{ bos_token }}
{%- for message in messages %}
    {{- '<|im_start|>' + message.role + '\\n' }}
    {{- message.content + '<|im_end|>\\n' }}
{%- endfor %}`,
  context: {
    messages: [
      { role: "system", content: "You are a helpful assistant." },
      { role: "user", content: "Is whitespace important?" },
      { role: "assistant", content: "Yes. The model sees every space." },
    ],
    bos_token: "<s>",
    eos_token: "<|im_end|>",
  },
  target:
    "<s><|im_start|>system\n" +
    "You are a helpful assistant.<|im_end|>\n" +
    "<|im_start|>user\n" +
    "Is whitespace important?<|im_end|>\n" +
    "<|im_start|>assistant\n" +
    "Yes. The model sees every space.<|im_end|>\n",
  hints: [
    "Compare the output with the target and find where each extra character comes from: the line break after `{{ bos_token }}`, the four spaces before each `{{`, and the line break after each `}}`.",
    "`{{-` removes everything between the previous tag and this one. That covers this line's indentation and the line break at the end of the line above.",
    "Four tags need a `-` on their left side: `{%- for`, both `{{-` expressions inside the loop, and `{%- endfor`.",
  ],
  checks: [
    {
      label: "with content that has its own spaces and line breaks",
      context: {
        messages: [
          { role: "user", content: "  Two leading spaces,\n\na blank line, and a trailing space. " },
          { role: "assistant", content: "All of it is kept." },
        ],
        bos_token: "<s>",
        eos_token: "<|im_end|>",
      },
      target:
        "<s><|im_start|>user\n" +
        "  Two leading spaces,\n" +
        "\n" +
        "a blank line, and a trailing space. <|im_end|>\n" +
        "<|im_start|>assistant\n" +
        "All of it is kept.<|im_end|>\n",
    },
    {
      label: "with a different BOS token",
      context: {
        messages: [{ role: "user", content: "Hi" }],
        bos_token: "<|startoftext|>",
        eos_token: "<|im_end|>",
      },
      target: "<|startoftext|><|im_start|>user\nHi<|im_end|>\n",
    },
  ],
};

// ---------------------------------------------------------------------------
// 4. The generation prompt
// ---------------------------------------------------------------------------

const generationPrompt: Lesson = {
  id: "generation-prompt",
  title: "The generation prompt",
  summary: "End the prompt with the start of an assistant turn when the caller asks for it.",
  body: `So far the output ends where the last message ends. For generation that is not enough. A model continues whatever text it is given, so the prompt has to end with the opening of an assistant turn. Without it the model may keep writing the user's message, or write a role header of its own. The few tokens that open the reply are called the generation prompt.

In ChatML the generation prompt is \`<|im_start|>assistant\` and a line break. There is no \`<|im_end|>\` after it: the model writes the reply and ends the turn itself.

transformers passes a boolean named \`add_generation_prompt\` to every template. \`apply_chat_template(messages, add_generation_prompt=True)\` sets it. The default is \`False\`, which is what you want when formatting finished conversations for training. Nothing is added automatically: the template has to act on the flag itself, with an \`if\` statement.

\`\`\`jinja
{%- if add_generation_prompt %}
    {{- 'the text that opens the reply' }}
{%- endif %}
\`\`\`

\`{% if ... %}\` writes its body only when the condition is true and is closed by \`{% endif %}\`. \`{% else %}\` and \`{% elif other_condition %}\` branches are available too. The block goes after the loop, because the generation prompt follows the last message.`,
  task: "After the messages, write `<|im_start|>assistant` and a line break, but only when `add_generation_prompt` is true.",
  starter: `{{- bos_token }}
{%- for message in messages %}
    {{- '<|im_start|>' + message.role + '\\n' + message.content + '<|im_end|>\\n' }}
{%- endfor %}`,
  solution: `{{- bos_token }}
{%- for message in messages %}
    {{- '<|im_start|>' + message.role + '\\n' + message.content + '<|im_end|>\\n' }}
{%- endfor %}
{%- if add_generation_prompt %}
    {{- '<|im_start|>assistant\\n' }}
{%- endif %}`,
  context: {
    messages: [
      { role: "system", content: "You are a helpful assistant." },
      { role: "user", content: "Write a haiku about tokens." },
    ],
    add_generation_prompt: true,
    bos_token: "<s>",
    eos_token: "<|im_end|>",
  },
  target:
    "<s><|im_start|>system\n" +
    "You are a helpful assistant.<|im_end|>\n" +
    "<|im_start|>user\n" +
    "Write a haiku about tokens.<|im_end|>\n" +
    "<|im_start|>assistant\n",
  hints: [
    "The new block goes after `{%- endfor %}`. Inside the loop it would be written after every message.",
    "Wrap the new text in `{%- if add_generation_prompt %}` and `{%- endif %}`.",
    "The text itself is one expression: `{{- '<|im_start|>assistant\\n' }}`.",
  ],
  checks: [
    {
      label: "with add_generation_prompt set to false",
      context: {
        messages: [
          { role: "user", content: "Hi" },
          { role: "assistant", content: "Hello!" },
        ],
        add_generation_prompt: false,
        bos_token: "<s>",
        eos_token: "<|im_end|>",
      },
      target: "<s><|im_start|>user\nHi<|im_end|>\n<|im_start|>assistant\nHello!<|im_end|>\n",
    },
    {
      label: "with add_generation_prompt set to true after a longer conversation",
      context: {
        messages: [
          { role: "user", content: "Hi" },
          { role: "assistant", content: "Hello!" },
          { role: "user", content: "What can you do?" },
        ],
        add_generation_prompt: true,
        bos_token: "<s>",
        eos_token: "<|im_end|>",
      },
      target:
        "<s><|im_start|>user\n" +
        "Hi<|im_end|>\n" +
        "<|im_start|>assistant\n" +
        "Hello!<|im_end|>\n" +
        "<|im_start|>user\n" +
        "What can you do?<|im_end|>\n" +
        "<|im_start|>assistant\n",
    },
  ],
};

// ---------------------------------------------------------------------------
// 5. System prompts and guard rails
// ---------------------------------------------------------------------------

const systemAndGuards: Lesson = {
  id: "system-prompts-and-guard-rails",
  title: "System prompts and guard rails",
  summary: "Handle a missing system message and refuse input the template cannot format.",
  body: `Conversations do not all have the same shape. Some start with a system message, which holds instructions for the whole conversation, and some do not. A template has to decide what to do in each case. It should also refuse input it cannot format, instead of producing a prompt the model was never trained on.

For the system message there are two common designs. Some templates insert a default system prompt when the conversation has none. Templates for models without a system role often move the system text to the start of the first user turn; Gemma 3's template does this. Either way the template has to look at the first message:

\`\`\`jinja
{%- if messages[0].role == 'system' %}
    {{- 'the conversation starts with a system message' }}
{%- endif %}
\`\`\`

\`messages[0]\` is the first item of the list. \`==\` and \`!=\` compare two values, \`in\` and \`not in\` test whether a value is in a list such as \`['user', 'assistant']\`, and conditions combine with \`and\`, \`or\` and \`not\`.

By default Jinja is forgiving, and transformers keeps that default: printing a variable or key that does not exist writes nothing and raises no error. In the same way, a template that only has branches for the roles it knows skips any other message without a word. To fail loudly instead, transformers adds a function that is not part of standard Jinja: \`raise_exception(message)\`. Calling it stops the render, and \`apply_chat_template\` raises an error carrying your message.

\`\`\`jinja
{%- if message.role == 'tool' %}
    {{- raise_exception('This template does not support tool messages.') }}
{%- endif %}
\`\`\``,
  task: "If the first message is not a system message, begin with a system turn that says `You are a helpful assistant.`. In the loop, call `raise_exception` for any role other than `system`, `user` or `assistant`; the checks compare output only, so that part is for you to try with a `tool` message.",
  starter: `{{- bos_token }}
{%- for message in messages %}
    {{- '<|im_start|>' + message.role + '\\n' + message.content + '<|im_end|>\\n' }}
{%- endfor %}
{%- if add_generation_prompt %}
    {{- '<|im_start|>assistant\\n' }}
{%- endif %}`,
  solution: `{{- bos_token }}
{%- if messages[0].role != 'system' %}
    {{- '<|im_start|>system\\nYou are a helpful assistant.<|im_end|>\\n' }}
{%- endif %}
{%- for message in messages %}
    {%- if message.role not in ['system', 'user', 'assistant'] %}
        {{- raise_exception('Unsupported role: ' + message.role) }}
    {%- endif %}
    {{- '<|im_start|>' + message.role + '\\n' + message.content + '<|im_end|>\\n' }}
{%- endfor %}
{%- if add_generation_prompt %}
    {{- '<|im_start|>assistant\\n' }}
{%- endif %}`,
  context: {
    messages: [{ role: "user", content: "Which planet is the largest?" }],
    add_generation_prompt: true,
    bos_token: "<s>",
    eos_token: "<|im_end|>",
  },
  target:
    "<s><|im_start|>system\n" +
    "You are a helpful assistant.<|im_end|>\n" +
    "<|im_start|>user\n" +
    "Which planet is the largest?<|im_end|>\n" +
    "<|im_start|>assistant\n",
  hints: [
    "The default system turn is written before the loop, right after `bos_token`, because it has to come before the first message.",
    "`{%- if messages[0].role != 'system' %}` is true when the conversation does not start with a system message.",
    "The default turn fits in one string: `'<|im_start|>system\\nYou are a helpful assistant.<|im_end|>\\n'`.",
    "For the guard, put `{%- if message.role not in ['system', 'user', 'assistant'] %}` at the top of the loop body and call `{{- raise_exception('Unsupported role: ' + message.role) }}` inside it.",
  ],
  checks: [
    {
      label: "with a system message already present",
      context: {
        messages: [
          { role: "system", content: "You are a pirate." },
          { role: "user", content: "Hello" },
        ],
        add_generation_prompt: true,
        bos_token: "<s>",
        eos_token: "<|im_end|>",
      },
      target:
        "<s><|im_start|>system\n" +
        "You are a pirate.<|im_end|>\n" +
        "<|im_start|>user\n" +
        "Hello<|im_end|>\n" +
        "<|im_start|>assistant\n",
    },
    {
      label: "with no system message and no generation prompt",
      context: {
        messages: [
          { role: "user", content: "Hello" },
          { role: "assistant", content: "Hi there." },
        ],
        add_generation_prompt: false,
        bos_token: "<s>",
        eos_token: "<|im_end|>",
      },
      target:
        "<s><|im_start|>system\n" +
        "You are a helpful assistant.<|im_end|>\n" +
        "<|im_start|>user\n" +
        "Hello<|im_end|>\n" +
        "<|im_start|>assistant\n" +
        "Hi there.<|im_end|>\n",
    },
  ],
};

// ---------------------------------------------------------------------------
// 6. Tools
// ---------------------------------------------------------------------------

const WEATHER_TOOL = {
  type: "function",
  function: {
    name: "get_weather",
    description: "Get the current temperature (°C) & sky condition for a city.",
    parameters: {
      type: "object",
      properties: { city: { type: "string", description: "City name, e.g. Paris" } },
      required: ["city"],
    },
  },
};

const WEATHER_TOOL_JSON =
  '{"type": "function", "function": {"name": "get_weather", ' +
  '"description": "Get the current temperature (°C) & sky condition for a city.", ' +
  '"parameters": {"type": "object", "properties": {"city": {"type": "string", "description": "City name, e.g. Paris"}}, ' +
  '"required": ["city"]}}}';

const tools: Lesson = {
  id: "tools",
  title: "Tools",
  summary: "Show the model its tools as JSON, and format tool calls and tool results.",
  body: `Tool calling lets a model ask the application to run a function. It brings three new things into the template's input. \`tools\` is a list of the functions the model may call, each described by a JSON schema; when the caller passes no tools it is \`None\` (undefined before transformers 4.42), so \`{% if tools %}\` is the usual test. An assistant message may have \`tool_calls\`, a list of the calls the model made. And a message with the role \`tool\` holds the result of one call.

The model has to be shown the tool definitions as text, and the usual choice is JSON. The \`tojson\` filter converts a value to a JSON string. A filter is a function applied with a pipe: \`{{ tool | tojson }}\`. transformers (4.42 and later) replaces Jinja's built-in \`tojson\` with its own. Its version does not escape HTML characters (the built-in one turns \`<\`, \`>\`, \`&\` and \`'\` into escapes such as \`\\u003c\`), it keeps non-ASCII characters as they are, and it accepts \`indent\`, as in \`{{ tools | tojson(indent=2) }}\`. You can see the first two points in this exercise's target, where \`&\` and \`°\` appear unchanged.

Each entry of \`tool_calls\` has the shape \`{"type": "function", "function": {"name": ..., "arguments": {...}}}\`. transformers expects \`arguments\` to be a dictionary, not a JSON string as in the OpenAI API, so the template passes it through \`tojson\` as well:

\`\`\`jinja
{%- if message.tool_calls %}
    {%- for tool_call in message.tool_calls %}
        {{- tool_call.function.name + ': ' }}
        {{- tool_call.function.arguments | tojson }}
    {%- endfor %}
{%- endif %}
\`\`\`

Most assistant messages have no \`tool_calls\`, and a message that only calls tools may have empty or no \`content\`. An empty string and a missing key both count as false in an \`if\`, which is why the example tests \`message.tool_calls\` before looping, and why the starter tests \`message.content\` before printing it.

The format in this exercise puts JSON between \`<tools>\`, \`<tool_call>\` and \`<tool_response>\` tags. It is modelled on the format of the Hermes and Qwen models. Other models use different markers, but the template techniques are the same. Note how the starter's assistant branch begins each piece with \`'\\n'\` instead of ending the previous one with it: that way the turn comes out right whether it has content, tool calls or both.`,
  task: "Match the target: add the tools section to the system turn when `tools` is given, write each assistant tool call as a `<tool_call>` block, and wrap the content of a `tool` message in `<tool_response>` tags. Use `tojson` for the tool definitions and for the call arguments; in this exercise the conversation always starts with a system message.",
  starter: `{{- bos_token }}
{%- for message in messages %}
    {%- if message.role == 'system' %}
        {{- '<|im_start|>system\\n' + message.content }}
        {{- '<|im_end|>\\n' }}
    {%- elif message.role == 'assistant' %}
        {{- '<|im_start|>assistant' }}
        {%- if message.content %}
            {{- '\\n' + message.content }}
        {%- endif %}
        {{- '<|im_end|>\\n' }}
    {%- else %}
        {{- '<|im_start|>' + message.role + '\\n' + message.content + '<|im_end|>\\n' }}
    {%- endif %}
{%- endfor %}
{%- if add_generation_prompt %}
    {{- '<|im_start|>assistant\\n' }}
{%- endif %}`,
  solution: `{{- bos_token }}
{%- for message in messages %}
    {%- if message.role == 'system' %}
        {{- '<|im_start|>system\\n' + message.content }}
        {%- if tools %}
            {{- '\\n\\n# Tools\\n<tools>' }}
            {%- for tool in tools %}
                {{- '\\n' }}
                {{- tool | tojson }}
            {%- endfor %}
            {{- '\\n</tools>' }}
        {%- endif %}
        {{- '<|im_end|>\\n' }}
    {%- elif message.role == 'assistant' %}
        {{- '<|im_start|>assistant' }}
        {%- if message.content %}
            {{- '\\n' + message.content }}
        {%- endif %}
        {%- if message.tool_calls %}
            {%- for tool_call in message.tool_calls %}
                {{- '\\n<tool_call>\\n{"name": "' + tool_call.function.name + '", "arguments": ' }}
                {{- tool_call.function.arguments | tojson }}
                {{- '}\\n</tool_call>' }}
            {%- endfor %}
        {%- endif %}
        {{- '<|im_end|>\\n' }}
    {%- elif message.role == 'tool' %}
        {{- '<|im_start|>tool\\n<tool_response>\\n' + message.content + '\\n</tool_response><|im_end|>\\n' }}
    {%- else %}
        {{- '<|im_start|>' + message.role + '\\n' + message.content + '<|im_end|>\\n' }}
    {%- endif %}
{%- endfor %}
{%- if add_generation_prompt %}
    {{- '<|im_start|>assistant\\n' }}
{%- endif %}`,
  context: {
    messages: [
      { role: "system", content: "You are a helpful assistant." },
      { role: "user", content: "Is it warmer in Paris or in Oslo right now?" },
      {
        role: "assistant",
        content: "",
        tool_calls: [
          { id: "pAr15Wx01", type: "function", function: { name: "get_weather", arguments: { city: "Paris" } } },
          { id: "o5L0qTz02", type: "function", function: { name: "get_weather", arguments: { city: "Oslo" } } },
        ],
      },
      { role: "tool", tool_call_id: "pAr15Wx01", content: '{"temperature": 18, "sky": "cloudy"}' },
      { role: "tool", tool_call_id: "o5L0qTz02", content: '{"temperature": 9, "sky": "clear"}' },
    ],
    tools: [WEATHER_TOOL],
    add_generation_prompt: true,
    bos_token: "<s>",
    eos_token: "<|im_end|>",
  },
  target:
    "<s><|im_start|>system\n" +
    "You are a helpful assistant.\n" +
    "\n" +
    "# Tools\n" +
    "<tools>\n" +
    WEATHER_TOOL_JSON +
    "\n" +
    "</tools><|im_end|>\n" +
    "<|im_start|>user\n" +
    "Is it warmer in Paris or in Oslo right now?<|im_end|>\n" +
    "<|im_start|>assistant\n" +
    "<tool_call>\n" +
    '{"name": "get_weather", "arguments": {"city": "Paris"}}\n' +
    "</tool_call>\n" +
    "<tool_call>\n" +
    '{"name": "get_weather", "arguments": {"city": "Oslo"}}\n' +
    "</tool_call><|im_end|>\n" +
    "<|im_start|>tool\n" +
    "<tool_response>\n" +
    '{"temperature": 18, "sky": "cloudy"}\n' +
    "</tool_response><|im_end|>\n" +
    "<|im_start|>tool\n" +
    "<tool_response>\n" +
    '{"temperature": 9, "sky": "clear"}\n' +
    "</tool_response><|im_end|>\n" +
    "<|im_start|>assistant\n",
  hints: [
    "There are three places to change: the system branch (the tools section), the assistant branch (the tool calls), and a new `{%- elif message.role == 'tool' %}` branch.",
    "In the system branch, between the content and `<|im_end|>`: `{%- if tools %}`, then `'\\n\\n# Tools\\n<tools>'`, then a loop that writes `'\\n'` and `{{- tool | tojson }}` for each tool, then `'\\n</tools>'`.",
    "In the assistant branch, before `<|im_end|>`: test `{%- if message.tool_calls %}` and loop over the calls. Each call takes three expressions: `{{- '\\n<tool_call>\\n{\"name\": \"' + tool_call.function.name + '\", \"arguments\": ' }}`, then `{{- tool_call.function.arguments | tojson }}`, then `{{- '}\\n</tool_call>' }}`.",
    "The tool branch is one expression: `{{- '<|im_start|>tool\\n<tool_response>\\n' + message.content + '\\n</tool_response><|im_end|>\\n' }}`.",
  ],
  checks: [
    {
      label: "with no tools",
      context: {
        messages: [
          { role: "system", content: "Be brief." },
          { role: "user", content: "Hi" },
          { role: "assistant", content: "Hello." },
        ],
        add_generation_prompt: false,
        bos_token: "<s>",
        eos_token: "<|im_end|>",
      },
      target:
        "<s><|im_start|>system\n" +
        "Be brief.<|im_end|>\n" +
        "<|im_start|>user\n" +
        "Hi<|im_end|>\n" +
        "<|im_start|>assistant\n" +
        "Hello.<|im_end|>\n",
    },
    {
      label: "with two tools and an assistant message that has both text and a tool call",
      context: {
        messages: [
          { role: "system", content: "You can use tools." },
          { role: "user", content: "What is 12.5 % of 80?" },
          {
            role: "assistant",
            content: "Let me calculate that.",
            tool_calls: [
              { id: "cA1cU8x03", type: "function", function: { name: "calculate", arguments: { expression: "0.125 * 80", digits: 2 } } },
            ],
          },
          { role: "tool", tool_call_id: "cA1cU8x03", content: "10.0" },
          { role: "assistant", content: "12.5 % of 80 is 10." },
        ],
        tools: [
          {
            type: "function",
            function: {
              name: "calculate",
              description: "Evaluate an arithmetic expression.",
              parameters: {
                type: "object",
                properties: {
                  expression: { type: "string", description: "The expression, e.g. 2 * (3 + 4)" },
                  digits: { type: "integer", description: "Decimal places to round to" },
                },
                required: ["expression"],
              },
            },
          },
          WEATHER_TOOL,
        ],
        add_generation_prompt: false,
        bos_token: "<s>",
        eos_token: "<|im_end|>",
      },
      target:
        "<s><|im_start|>system\n" +
        "You can use tools.\n" +
        "\n" +
        "# Tools\n" +
        "<tools>\n" +
        '{"type": "function", "function": {"name": "calculate", "description": "Evaluate an arithmetic expression.", ' +
        '"parameters": {"type": "object", "properties": {"expression": {"type": "string", "description": "The expression, e.g. 2 * (3 + 4)"}, ' +
        '"digits": {"type": "integer", "description": "Decimal places to round to"}}, ' +
        '"required": ["expression"]}}}\n' +
        WEATHER_TOOL_JSON +
        "\n" +
        "</tools><|im_end|>\n" +
        "<|im_start|>user\n" +
        "What is 12.5 % of 80?<|im_end|>\n" +
        "<|im_start|>assistant\n" +
        "Let me calculate that.\n" +
        "<tool_call>\n" +
        '{"name": "calculate", "arguments": {"expression": "0.125 * 80", "digits": 2}}\n' +
        "</tool_call><|im_end|>\n" +
        "<|im_start|>tool\n" +
        "<tool_response>\n" +
        "10.0\n" +
        "</tool_response><|im_end|>\n" +
        "<|im_start|>assistant\n" +
        "12.5 % of 80 is 10.<|im_end|>\n",
    },
  ],
};

// ---------------------------------------------------------------------------
// 7. Reasoning and history
// ---------------------------------------------------------------------------

const reasoning: Lesson = {
  id: "reasoning-and-history",
  title: "Reasoning and history",
  summary: "Show a model's thinking for the final turn only, and learn what that costs.",
  body: `Reasoning models write out their thinking before the final answer. In the message list the two are kept apart: an assistant message has the answer in \`content\` and may have the thinking in \`reasoning_content\`. The template decides whether the thinking is written back into the prompt, and how. The usual form is between \`<think>\` and \`</think>\`.

Many templates do not replay old reasoning. It can be long, and it is rarely needed to continue the conversation, so the template writes it for the latest turn only and leaves it out of earlier ones. To know where a message sits in the list, use the \`loop\` variable that Jinja provides inside every \`for\` loop. \`loop.first\` and \`loop.last\` are true on the first and last pass, \`loop.index0\` counts passes from 0, and \`loop.index\` counts from 1.

\`\`\`jinja
{%- for message in messages %}
    {%- if loop.last %}
        {{- 'The final message is from: ' + message.role }}
    {%- endif %}
{%- endfor %}
\`\`\`

A related tool is \`namespace\`. A variable assigned with \`{% set %}\` inside a loop is gone when that pass ends, so a loop cannot update an outer variable directly. \`{% set ns = namespace(last_user=-1) %}\` creates an object whose attributes can be changed from inside a loop, with \`{% set ns.last_user = loop.index0 %}\`. Qwen3's template uses this technique to find the last user message, and keeps reasoning only for the assistant messages after it.

Dropping reasoning has a cost. Inference servers keep a cache of the computation done for a prompt (the KV cache) and reuse it when the next prompt starts with exactly the same tokens. When the model generated a turn, its thinking was part of that token sequence. On the next request the template writes the same turn without the thinking, so the new prompt stops matching the cached one at that point, and everything after it is computed again. Keeping all reasoning keeps the prefix stable but fills the context window faster. It is a trade-off, and the template is where it gets decided.`,
  task: "Write `reasoning_content` between `<think>` and `</think>` in front of the content, as in the target, but only for an assistant message that is the final message of the conversation. Earlier assistant turns, and messages without reasoning, show only their content.",
  starter: `{{- bos_token }}
{%- for message in messages %}
    {{- '<|im_start|>' + message.role + '\\n' }}
    {{- message.content + '<|im_end|>\\n' }}
{%- endfor %}
{%- if add_generation_prompt %}
    {{- '<|im_start|>assistant\\n' }}
{%- endif %}`,
  solution: `{{- bos_token }}
{%- for message in messages %}
    {{- '<|im_start|>' + message.role + '\\n' }}
    {%- if message.role == 'assistant' and loop.last and message.reasoning_content %}
        {{- '<think>\\n' + message.reasoning_content + '\\n</think>\\n\\n' }}
    {%- endif %}
    {{- message.content + '<|im_end|>\\n' }}
{%- endfor %}
{%- if add_generation_prompt %}
    {{- '<|im_start|>assistant\\n' }}
{%- endif %}`,
  context: {
    messages: [
      { role: "user", content: "What is 17 times 3?" },
      { role: "assistant", reasoning_content: "17 times 3 is 30 plus 21, which is 51.", content: "51" },
      { role: "user", content: "Add 9 to that." },
      { role: "assistant", reasoning_content: "The previous result was 51. 51 plus 9 is 60.", content: "60" },
    ],
    add_generation_prompt: false,
    bos_token: "<s>",
    eos_token: "<|im_end|>",
  },
  target:
    "<s><|im_start|>user\n" +
    "What is 17 times 3?<|im_end|>\n" +
    "<|im_start|>assistant\n" +
    "51<|im_end|>\n" +
    "<|im_start|>user\n" +
    "Add 9 to that.<|im_end|>\n" +
    "<|im_start|>assistant\n" +
    "<think>\n" +
    "The previous result was 51. 51 plus 9 is 60.\n" +
    "</think>\n" +
    "\n" +
    "60<|im_end|>\n",
  hints: [
    "The thinking goes between the role line and the content, so add an `if` block between the two expressions in the loop.",
    "Three things must all be true: the role is `assistant`, the message is the last one (`loop.last`), and it has reasoning (`message.reasoning_content`). Join them with `and`.",
    "Inside the block: `{{- '<think>\\n' + message.reasoning_content + '\\n</think>\\n\\n' }}`.",
  ],
  checks: [
    {
      label: "when the conversation ends with a user message",
      context: {
        messages: [
          { role: "user", content: "What is 17 times 3?" },
          { role: "assistant", reasoning_content: "17 times 3 is 30 plus 21, which is 51.", content: "51" },
          { role: "user", content: "Add 9 to that." },
        ],
        add_generation_prompt: true,
        bos_token: "<s>",
        eos_token: "<|im_end|>",
      },
      target:
        "<s><|im_start|>user\n" +
        "What is 17 times 3?<|im_end|>\n" +
        "<|im_start|>assistant\n" +
        "51<|im_end|>\n" +
        "<|im_start|>user\n" +
        "Add 9 to that.<|im_end|>\n" +
        "<|im_start|>assistant\n",
    },
    {
      label: "when the final assistant message has no reasoning",
      context: {
        messages: [
          { role: "user", content: "Say hi." },
          { role: "assistant", content: "Hi." },
        ],
        add_generation_prompt: false,
        bos_token: "<s>",
        eos_token: "<|im_end|>",
      },
      target: "<s><|im_start|>user\nSay hi.<|im_end|>\n<|im_start|>assistant\nHi.<|im_end|>\n",
    },
  ],
};

// ---------------------------------------------------------------------------
// 8. Pitfalls: double BOS and the generation mask
// ---------------------------------------------------------------------------

const pitfalls: Lesson = {
  id: "double-bos-and-generation-mask",
  title: "Pitfalls: double BOS and the generation mask",
  summary: "Emit the BOS token exactly once, and meet the tag that marks assistant text for training.",
  body: `This lesson covers two things that go wrong without any error message. The prompt is just slightly off, or the training mask is empty, and nothing tells you.

The first is a doubled BOS token. BOS should appear exactly once, at the very start. One way to get more is inside the template: \`bos_token\` written in the loop body is emitted for every message. The other way is outside the template. \`apply_chat_template(..., tokenize=True)\` tokenizes the rendered text without adding special tokens, because the template already wrote them. But if you render with \`tokenize=False\` and then call the tokenizer on that string yourself, its default \`add_special_tokens=True\` applies, and a tokenizer that adds BOS on its own puts a second one in front. Pass \`add_special_tokens=False\` when you tokenize text that came out of a chat template.

Inside the template there are two ways to write something once: put it before the loop, or test \`loop.first\`.

\`\`\`jinja
{%- for message in messages %}
    {%- if loop.first %}
        {{- bos_token }}
    {%- endif %}
    {{- message.content }}
{%- endfor %}
\`\`\`

The second topic is the generation mask. When fine-tuning, you often want the loss computed only on the tokens the assistant wrote, not on system and user text. transformers (4.43 and later) adds a tag for this that standard Jinja does not have: \`{% generation %}\` ... \`{% endgeneration %}\`. It does not change the rendered text. It marks which parts of the output are assistant text, and \`apply_chat_template(..., return_dict=True, return_assistant_tokens_mask=True)\` then returns \`assistant_masks\`, with 1 for tokens inside the marked parts and 0 everywhere else.

\`\`\`jinja
{{- '<|start_header_id|>assistant<|end_header_id|>\\n\\n' }}
{%- generation %}
    {{- message.content + '<|eot_id|>' }}
{%- endgeneration %}
\`\`\`

A template without the tag renders the same text, but the mask then has nothing to mark. Jinja outside transformers rejects the tag as unknown, and other engines treat it in their own way, so this exercise leaves it out.

The exercise uses the Llama 3 format instead of ChatML: \`<|start_header_id|>\`, the role, \`<|end_header_id|>\`, an empty line, the content, and \`<|eot_id|>\` with no line break after it. Its BOS token is \`<|begin_of_text|>\`.`,
  task: "The starter writes the BOS token in front of every message. Change it so that BOS appears exactly once, at the start of the output.",
  starter: `{%- for message in messages %}
    {{- bos_token + '<|start_header_id|>' + message.role + '<|end_header_id|>\\n\\n' + message.content + '<|eot_id|>' }}
{%- endfor %}
{%- if add_generation_prompt %}
    {{- '<|start_header_id|>assistant<|end_header_id|>\\n\\n' }}
{%- endif %}`,
  solution: `{{- bos_token }}
{%- for message in messages %}
    {{- '<|start_header_id|>' + message.role + '<|end_header_id|>\\n\\n' + message.content + '<|eot_id|>' }}
{%- endfor %}
{%- if add_generation_prompt %}
    {{- '<|start_header_id|>assistant<|end_header_id|>\\n\\n' }}
{%- endif %}`,
  context: {
    messages: [
      { role: "system", content: "You are a helpful assistant." },
      { role: "user", content: "How many BOS tokens should a prompt have?" },
      { role: "assistant", content: "Exactly one." },
      { role: "user", content: "And where?" },
    ],
    add_generation_prompt: true,
    bos_token: "<|begin_of_text|>",
    eos_token: "<|eot_id|>",
  },
  target:
    "<|begin_of_text|><|start_header_id|>system<|end_header_id|>\n" +
    "\n" +
    "You are a helpful assistant.<|eot_id|><|start_header_id|>user<|end_header_id|>\n" +
    "\n" +
    "How many BOS tokens should a prompt have?<|eot_id|><|start_header_id|>assistant<|end_header_id|>\n" +
    "\n" +
    "Exactly one.<|eot_id|><|start_header_id|>user<|end_header_id|>\n" +
    "\n" +
    "And where?<|eot_id|><|start_header_id|>assistant<|end_header_id|>\n" +
    "\n",
  hints: [
    "Count the `<|begin_of_text|>` tokens in the starter's output. There is one per message.",
    "Everything in the body of a `for` loop is written once per message. Text that must appear once belongs before the loop, or behind `{%- if loop.first %}`.",
    "Remove `bos_token + ` from the expression in the loop, and add `{{- bos_token }}` as the first line of the template.",
  ],
  checks: [
    {
      label: "with a different BOS token",
      context: {
        messages: [
          { role: "user", content: "Hi" },
          { role: "assistant", content: "Hello!" },
        ],
        add_generation_prompt: false,
        bos_token: "<s>",
        eos_token: "<|eot_id|>",
      },
      target:
        "<s><|start_header_id|>user<|end_header_id|>\n" +
        "\n" +
        "Hi<|eot_id|><|start_header_id|>assistant<|end_header_id|>\n" +
        "\n" +
        "Hello!<|eot_id|>",
    },
    {
      label: "with three user and assistant turns",
      context: {
        messages: [
          { role: "user", content: "One" },
          { role: "assistant", content: "Two" },
          { role: "user", content: "Three" },
        ],
        add_generation_prompt: true,
        bos_token: "<|begin_of_text|>",
        eos_token: "<|eot_id|>",
      },
      target:
        "<|begin_of_text|><|start_header_id|>user<|end_header_id|>\n" +
        "\n" +
        "One<|eot_id|><|start_header_id|>assistant<|end_header_id|>\n" +
        "\n" +
        "Two<|eot_id|><|start_header_id|>user<|end_header_id|>\n" +
        "\n" +
        "Three<|eot_id|><|start_header_id|>assistant<|end_header_id|>\n" +
        "\n",
    },
  ],
};

export const LESSONS: Lesson[] = [
  messagesLoop,
  specialTokens,
  whitespaceControl,
  generationPrompt,
  systemAndGuards,
  tools,
  reasoning,
  pitfalls,
];
