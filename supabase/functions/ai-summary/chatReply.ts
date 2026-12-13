const dispositions = ["answer", "outside_scope", "insufficient_evidence"] as const;
type ChatDisposition = typeof dispositions[number];

export const chatReplyFormat = {
  type: "json_schema",
  json_schema: {
    name: "deckly_document_reply",
    strict: true,
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["disposition", "answer", "response_language"],
      properties: {
        disposition: {
          type: "string",
          enum: dispositions,
          description: "Classify the current question, not earlier turns, relative to the selected material.",
        },
        answer: {
          type: "string",
          description: "A brief grounded answer, an explanation of missing evidence, or an empty string for outside_scope.",
        },
        response_language: {
          type: "string",
          description: "BCP 47 language tag for this turn's reply, including when answer is empty.",
        },
      },
    },
  },
} as const;

export const outsideScopeReply = "I can help with the material you’re viewing. Ask a question about this document or collection.";

const outsideScopeReplies = new Map([
  ["ar", "يمكنني مساعدتك في فهم المحتوى الذي تعرضه. اطرح سؤالاً عن هذا المستند أو المجموعة."],
  ["de", "Ich kann dir bei den angezeigten Inhalten helfen. Stell eine Frage zu diesem Dokument oder zu dieser Sammlung."],
  ["es", "Puedo ayudarte con el contenido que estás viendo. Haz una pregunta sobre este documento o esta colección."],
  ["fr", "Je peux vous aider à comprendre le contenu affiché. Posez une question sur ce document ou cette collection."],
  ["hi", "मैं उस सामग्री को समझने में आपकी मदद कर सकता हूँ जिसे आप देख रहे हैं। इस दस्तावेज़ या संग्रह के बारे में कोई सवाल पूछें।"],
  ["ja", "表示中の資料についてお手伝いできます。この文書やコレクションについて質問してください。"],
  ["pt", "Posso ajudar com o conteúdo que você está vendo. Faça uma pergunta sobre este documento ou esta coleção."],
  ["zh", "我可以帮助你理解正在查看的内容。请就这份文档或这组资料提问。"],
]);

export function parseChatReply(content: string): { disposition: ChatDisposition; text: string } | null {
  let reply: unknown;
  try {
    reply = JSON.parse(content);
  } catch {
    return null;
  }
  if (!reply || typeof reply !== "object" || !("disposition" in reply) || !("answer" in reply)) return null;
  if (typeof reply.answer !== "string") return null;
  if (reply.disposition === "outside_scope") {
    const locale = "response_language" in reply && typeof reply.response_language === "string"
      ? reply.response_language.trim().toLowerCase().split("-")[0]
      : "";
    return { disposition: reply.disposition, text: outsideScopeReplies.get(locale) ?? outsideScopeReply };
  }
  if (reply.disposition !== "answer" && reply.disposition !== "insufficient_evidence") return null;
  const text = reply.answer.trim();
  return text ? { disposition: reply.disposition, text } : null;
}
