// The caller's real IP, used by the login rate limiter and the audit log.
// 1. On Lambda: API Gateway's sourceIp (from the gateway event, the client cannot change it).
// 2. On EC2 (TRUST_PROXY=1): the X-Real-IP header that OUR Nginx sets from the connection.
//    Nginx overwrites any X-Real-IP the client sends, Node listens on 127.0.0.1 only and the
//    EC2 security group only accepts traffic from the load balancer, so the header cannot be faked.
// 3. Otherwise (local dev, tests): the TCP connection's address.
// X-Forwarded-For is never read directly: a client can put anything in it.
function clientIp(req) {
  const context = req.apiGateway?.event?.requestContext;
  const gatewayIp = context?.http?.sourceIp || context?.identity?.sourceIp;
  if (gatewayIp) return gatewayIp;
  if (process.env.TRUST_PROXY === '1') {
    const realIp = req.headers?.['x-real-ip'];
    if (typeof realIp === 'string' && /^[0-9a-fA-F.:]{3,45}$/.test(realIp)) return realIp;
  }
  return req.socket?.remoteAddress || 'unknown';
}
module.exports = { clientIp };
