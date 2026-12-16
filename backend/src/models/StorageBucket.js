const mongoose = require('mongoose');

const blobObjectSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      trim: true,
    },
    sizeBytes: {
      type: Number,
      default: 0,
      min: 0,
    },
    contentType: {
      type: String,
      default: 'application/octet-stream',
    },
    etag: {
      type: String,
      default: '',
    },
    visibility: {
      type: String,
      enum: ['private', 'public-read'],
      default: 'private',
    },
    storageClass: {
      type: String,
      enum: ['Standard', 'Infrequent Access', 'Archive'],
      default: 'Standard',
    },
    // Optional small inline preview/payload (e.g. text/json/config blobs managed directly)
    previewText: {
      type: String,
      default: '',
    },
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    lastModified: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: true }
);

const storageBucketSchema = new mongoose.Schema(
  {
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: [true, 'Space bucket must belong to a Client'],
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Please provide a bucket name'],
      trim: true,
      lowercase: true,
      match: [/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'Bucket name must be 3-63 lowercase letters, numbers, dots, or hyphens'],
    },
    provider: {
      type: String,
      enum: ['DigitalOcean Spaces', 'AWS S3', 'Azure Blob', 'GCS', 'MinIO'],
      default: 'DigitalOcean Spaces',
    },
    region: {
      type: String,
      default: 'nyc3',
      trim: true,
    },
    endpoint: {
      type: String,
      default: '',
      trim: true,
    },
    visibility: {
      type: String,
      enum: ['private', 'public-read'],
      default: 'private',
    },
    cdnEnabled: {
      type: Boolean,
      default: false,
    },
    versioning: {
      type: Boolean,
      default: false,
    },
    quotaGb: {
      type: Number,
      default: 250,
      min: 1,
    },
    // Optional encrypted provider access key + secret (sealed with secretBox)
    accessKeyHint: {
      type: String,
      default: '',
    },
    credentials: {
      iv: String,
      tag: String,
      data: String,
    },
    blobs: [blobObjectSchema],
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (doc, ret) => {
        delete ret.credentials;
        return ret;
      },
    },
    toObject: { virtuals: true },
  }
);

storageBucketSchema.index({ clientId: 1, name: 1 }, { unique: true });

storageBucketSchema.virtual('totalObjects').get(function () {
  return Array.isArray(this.blobs) ? this.blobs.length : 0;
});

storageBucketSchema.virtual('totalBytes').get(function () {
  return Array.isArray(this.blobs)
    ? this.blobs.reduce((sum, b) => sum + (Number(b.sizeBytes) || 0), 0)
    : 0;
});

module.exports = mongoose.model('StorageBucket', storageBucketSchema);
