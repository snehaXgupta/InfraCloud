const mongoose = require('mongoose');

/**
 * Tenant-scoped SSH Key vault.
 * Private keys and passphrases are AES-256-GCM encrypted via services/secretBox
 * and are never returned in API responses.
 */
const sshKeySchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: [true, 'SSH key must belong to a Client'],
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Please provide a key name'],
      trim: true,
      maxlength: 80,
    },
    username: {
      type: String,
      default: 'root',
      trim: true,
    },
    port: {
      type: Number,
      default: 22,
      min: 1,
      max: 65535,
    },
    algorithm: {
      type: String,
      default: 'ed25519',
      trim: true,
    },
    fingerprint: {
      type: String,
      default: '',
    },
    publicKey: {
      type: String,
      default: '',
    },
    credentials: {
      iv: { type: String, required: true },
      tag: { type: String, required: true },
      data: { type: String, required: true },
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        delete ret.credentials;
        return ret;
      },
    },
  }
);

sshKeySchema.index({ clientId: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('SshKey', sshKeySchema);
