const AuditLog = require('../models/AuditLog');

const resolveAuditClientId = ({ clientId, req, user, resourceType, resourceId, details }) => {
  if (clientId) return clientId;
  if (details?.clientId) return details.clientId;
  if (resourceType === 'Client' && resourceId) return resourceId;
  const currentUser = user || req?.user;
  if (Array.isArray(currentUser?.assignedClients) && currentUser.assignedClients.length === 1) {
    return currentUser.assignedClients[0];
  }
  return undefined;
};

const logAudit = async ({
  req,
  user,
  clientId,
  action,
  resourceType,
  resourceId = '',
  resourceName = '',
  status = 'Success',
  details = {},
}) => {
  try {
    const currentUser = user || req?.user;
    const ipAddress =
      req?.headers?.['x-forwarded-for'] ||
      req?.socket?.remoteAddress ||
      '127.0.0.1';
    const userAgent = req?.headers?.['user-agent'] || '';
    const resolvedClientId = resolveAuditClientId({
      clientId,
      req,
      user: currentUser,
      resourceType,
      resourceId,
      details,
    });

    await AuditLog.create({
      userId: currentUser?._id,
      userName: currentUser?.name || 'Automated System',
      userEmail: currentUser?.email || 'system@infra.internal',
      userRole: currentUser?.role || 'System',
      clientId: resolvedClientId || undefined,
      action,
      resourceType,
      resourceId: resourceId ? resourceId.toString() : '',
      resourceName,
      status,
      ipAddress,
      userAgent,
      details,
    });
  } catch (err) {
    console.error('[Audit Log Error]', err.message);
  }
};

module.exports = { logAudit };
