const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Please provide a name'],
      trim: true,
    },
    email: {
      type: String,
      required: [true, 'Please provide an email address'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [
        /^\S+@\S+\.\S+$/,
        'Please provide a valid email address',
      ],
    },
    passwordHash: {
      type: String,
      required: [true, 'Please provide a password'],
      select: false,
    },
    role: {
      type: String,
      enum: [
        'Platform Admin',
        'DevOps / Infrastructure',
        'Project Admin',
        'Client Admin',
        'Client Viewer',
        'Auditor',
        'Billing / Finance',
      ],
      default: 'Client Viewer',
    },
    status: {
      type: String,
      enum: ['active', 'suspended', 'pending'],
      default: 'active',
    },
    avatar: {
      type: String,
      default: '',
    },
    assignedClients: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Client',
      },
    ],
    // Optional per-server restriction within assignedClients. Empty = all servers in assignedClients.
    assignedServers: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Server',
      },
    ],
    // Optional per-bucket restriction within assignedClients. Empty = all spaces in assignedClients.
    assignedSpaces: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'StorageBucket',
      },
    ],
    lastLogin: {
      type: Date,
      default: Date.now,
    },
    passwordChangedAt: {
      type: Date,
    },
    failedLoginAttempts: {
      type: Number,
      default: 0,
    },
    lockUntil: {
      type: Date,
    },
    resetPasswordToken: {
      type: String,
      select: false,
    },
    resetPasswordExpires: {
      type: Date,
      select: false,
    },
    customPermissions: {
      servers: { type: Boolean, default: null },
      terminal: { type: Boolean, default: null },
      operations: { type: Boolean, default: null },
      alerts: { type: Boolean, default: null },
      costs: { type: Boolean, default: null },
      auditLogs: { type: Boolean, default: null },
      users: { type: Boolean, default: null },
      settings: { type: Boolean, default: null },
    },
  },
  {
    timestamps: true,
  }
);

userSchema.methods.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.passwordHash);
};

userSchema.pre('save', async function () {
  if (!this.isModified('passwordHash')) {
    return;
  }
  // If already bcrypt hashed, skip
  if (this.passwordHash.startsWith('$2a$') || this.passwordHash.startsWith('$2b$')) {
    return;
  }
  const salt = await bcrypt.genSalt(10);
  this.passwordHash = await bcrypt.hash(this.passwordHash, salt);
});

module.exports = mongoose.model('User', userSchema);
