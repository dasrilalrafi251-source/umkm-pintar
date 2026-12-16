import fs from 'node:fs';
import path from 'node:path';
import { createSeedData } from './seedData.js';

export class DataStore {
  constructor({ filePath = null, referenceDate = new Date() } = {}) {
    this.filePath = filePath;
    this.referenceDate = referenceDate;
    this.state = null;
    this.load();
  }

  load() {
    if (this.filePath && fs.existsSync(this.filePath)) {
      try {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        this.state = JSON.parse(raw);
        return this.state;
      } catch {
        // Fall back to fresh seed if file is corrupt
      }
    }
    this.state = createSeedData(this.referenceDate);
    this.save();
    return this.state;
  }

  save() {
    if (!this.filePath) return;
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf-8');
  }

  reset() {
    this.state = createSeedData(new Date());
    this.save();
    return this.state;
  }

  addAuditLog({ actor, role, action, detail, status = 'SUCCESS' }) {
    const entry = {
      id: `AUD-${this.state.auditLogs.length + 1}`,
      timestamp: new Date().toISOString(),
      actor: actor || 'anonymous',
      role: role || 'guest',
      action,
      detail,
      status,
    };
    this.state.auditLogs.unshift(entry);
    if (this.state.auditLogs.length > 200) {
      this.state.auditLogs.length = 200;
    }
    this.save();
    return entry;
  }
}
