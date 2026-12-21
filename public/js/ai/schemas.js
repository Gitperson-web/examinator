// JSON schemas for the AI's structured (JSON) answers.
// Every object lists all its properties as required and sets additionalProperties: false.

const obj = (properties) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const str = (description) => ({ type: "string", description });
const int = (description) => ({ type: "integer", description });
const num = (description) => ({ type: "number", description });
const bool = (description) => ({ type: "boolean", description });
const arr = (items, description) => ({ type: "array", items, description });

export const SUBJECT_TYPES = ["math", "reasoning", "english", "gk", "science", "computer", "other"];

const option = obj({
  label: str("Option label as it should be shown: A, B, C, D (convert 1/2/3/4 or a/b/c/d to A/B/C/D)."),
  text: str("Option text. Use $...$ LaTeX for maths. For a picture option write [Figure]."),
});

const question = obj({
  number: int("Question number as printed in the paper."),
  section: str("Section or subject heading the question belongs to, e.g. 'Quantitative Aptitude'. Use 'General' if none."),
  subject_type: { type: "string", enum: SUBJECT_TYPES, description: "Broad subject category." },
  topic: str("Specific topic, e.g. 'Time and Work', 'Syllogism', 'Synonyms', 'Modern History'."),
  type: { type: "string", enum: ["mcq", "numeric"], description: "mcq = choose an option; numeric = type a number." },
  passage: str("Shared passage, data table or directions this question depends on, repeated for every question of the set. Empty string if none."),
  text: str("Full question text, including every statement, Assertion/Reason and matching list printed before the answer choices; each statement on its own line. Use $...$ LaTeX for maths. Use markdown tables for data tables and matching lists."),
  options: arr(option, "Options in order. Empty array for numeric questions."),
  answer: str("Correct answer if the document gives it (answer key, 'Ans:', solutions): the option label (A-D) or the numeric value. Empty string if not given in the document."),
  solution: str("Solution or explanation printed in the document for this question. Empty string if none."),
  page: int("1-based page number where the question starts."),
  has_figure: bool("True if the question or its options rely on a diagram, figure, graph or image."),
});

export const extractSchema = obj({
  exam_title: str("Title of the paper as printed, or a short descriptive title."),
  exam_name: str("Name of the examination if identifiable (e.g. 'SSC CGL Tier 1', 'IBPS PO Prelims'). Empty string if unknown."),
  duration_minutes: int("Total duration if printed on the paper, otherwise 0."),
  marks_correct: num("Marks for a correct answer if printed, otherwise 0."),
  marks_wrong: num("Marks deducted for a wrong answer as a positive number (e.g. 0.25) if printed, otherwise 0."),
  answer_key_in_document: bool("True if the document contains an answer key or answers for the questions."),
  questions: arr(question, "Questions that START on the requested pages, in order."),
});

export const answerKeySchema = obj({
  answers: arr(
    obj({
      index: int("The question's index (the 'idx' value given in the question list)."),
      answer: str("Correct option label (A-D) or numeric value. Several accepted options separated by commas. 'BONUS' if the question was dropped/awarded to all."),
      solution: str("Solution text from the key if provided, else empty string."),
    }),
    "One entry per question that the key answers."
  ),
  notes: str("Anything the user should know, e.g. numbering mismatches. Empty string if none."),
});

export const solveSchema = obj({
  answers: arr(
    obj({
      index: int("The question's idx."),
      answer: str("Correct option label (A-D) or numeric value."),
      confidence: { type: "string", enum: ["high", "medium", "low"] },
    })
  ),
});

const optionAnalysis = obj({
  label: str("Option label."),
  is_correct: bool("Whether this option is the correct one."),
  reason: str("Why this option is correct, or exactly why it is wrong (the trap it represents)."),
});

export const explainSchema = obj({
  explanations: arr(
    obj({
      index: int("The question's idx."),
      correct_answer: str("The correct option label or value according to your own solution."),
      key_agrees: bool("True if your answer matches the provided answer key (true when no key was provided)."),
      key_note: str("If you disagree with the key, explain briefly. Else empty string."),
      concept: str("The core concept or rule tested, in one or two sentences."),
      explanation: str("Clear step-by-step solution. Use $...$ LaTeX for maths and numbered steps separated by newlines."),
      option_analysis: arr(optionAnalysis, "One entry per option (empty for numeric questions)."),
      shortcut: str("For maths/reasoning: the fastest exam shortcut or trick to solve this in seconds (option elimination, digit sum, unit digit, approximation, ratio method, etc). For other subjects: empty string or a quick elimination tip."),
      memory_trick: str("A mnemonic, pattern or memory hook to remember the fact/formula/rule. Empty string if not useful."),
      time_tip: str("How long this should take in the exam and how to save time on similar questions."),
      common_mistake: str("The most common mistake students make on this question type."),
    })
  ),
});

export const tricksSchema = obj({
  sheets: arr(
    obj({
      topic: str("Topic name."),
      subject_type: { type: "string", enum: ["math", "reasoning"] },
      key_formulas: arr(str("A formula or rule, with $...$ LaTeX.")),
      shortcuts: arr(
        obj({
          name: str("Short name of the trick."),
          method: str("How to apply it, step by step."),
          example: str("A worked example using the trick, with the answer."),
        })
      ),
      memory_tricks: arr(str("A mnemonic or pattern to remember.")),
      pitfalls: arr(str("A common trap or mistake to avoid.")),
    })
  ),
});
