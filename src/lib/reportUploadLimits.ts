/** Shared raw UTF-8 limits. JSON escaping and metadata have a separate HTTP cap. */
export const MAX_REPORT_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_REPORT_BATCH_BYTES = 20 * 1024 * 1024;
export const MAX_REPORT_FILES = 20;
export const MAX_REPORT_REQUEST_BYTES = 2 * MAX_REPORT_UPLOAD_BYTES + 64 * 1024;
