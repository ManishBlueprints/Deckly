export class DeckSummaryAccessError extends Error {
  constructor() {
    super("AI Summary is unavailable for this document.");
  }
}
