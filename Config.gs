/**
 * ============================================================================
 * AI GMAIL ASSISTANT - PRODUCTION CONFIGURATION (FULL SMART VERSION)
 * =================================================== **/
const CONFIG = {
  MODEL_NAME: "gemini-2.5-flash", // Fast & Efficient model
  MAX_CONTEXT_MSG: 15,            // Conversation history depth
  API_SECRET: "01828567716", // CHANGE THIS PASSWORD!
  SHEET_NAMES: {
    CONTACTS: "Contacts",
    SUMMARIES: "Summaries",
    LOGS: "SystemLogs",
    MEMORY: "ChatMemory"
  }
};