function sendError(res, status, code, message) { return res.status(status).json({ error: { code, message } }); }
class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err instanceof URIError) return sendError(res, 400, 'INVALID_INPUT', 'Invalid URL encoding.');
  if (err.type === 'encoding.unsupported' || err.type === 'charset.unsupported') return sendError(res, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported body encoding.');
  if (err.type === 'entity.too.large') return sendError(res, 413, 'BODY_TOO_LARGE', 'Body must be at most 10 KB.');
  if (err.type === 'entity.parse.failed') return sendError(res, 400, 'INVALID_JSON', 'Invalid JSON body.');
  if (err instanceof ApiError) return sendError(res, err.status, err.code, err.message);
  req.log?.('error', 'INTERNAL_ERROR', { method: req.method });
  return sendError(res, 500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
}
module.exports = { sendError, ApiError, errorHandler };
