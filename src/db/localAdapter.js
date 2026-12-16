/**
 * Adaptor penyimpanan lokal (In-Memory atau File JSON) yang membungkus DataStore & AuthService
 * agar memiliki kontrak async yang identik dengan PostgresStore.
 */
import { DataStore } from './store.js';
import { AuthService } from '../services/authService.js';
import { getMenuWithMeta, processSale, restockIngredient } from '../services/posService.js';
import { exportIncomeStatementCsv, generateIncomeStatement, recordExpense } from '../services/financeService.js';
import { generateStockForecast } from '../services/aiForecastService.js';
import { answerFinancialQuery } from '../services/aiChatbotService.js';

export class LocalStoreAdapter {
  constructor({ filePath = null, referenceDate = new Date() } = {}) {
    this.store = new DataStore({ filePath, referenceDate });
    this.auth = new AuthService(this.store);
  }

  getStorageType() {
    return this.store.filePath ? 'json-file' : 'in-memory';
  }

  async init() {
    return;
  }

  async getBusinessProfile() {
    return this.store.state.businessProfile;
  }

  async login(username, password) {
    return this.auth.login(username, password);
  }

  async verifyToken(token) {
    return this.auth.verifyToken(token);
  }

  async logout(token) {
    return this.auth.logout(token);
  }

  async requireRole(session, allowedRoles) {
    return this.auth.requireRole(session, allowedRoles);
  }

  async getMenu() {
    return getMenuWithMeta(this.store);
  }

  async getTransactions(limit = 30, cashierId = null) {
    const { transactions, users } = this.store.state;
    if (cashierId === null) return [...transactions].reverse().slice(0, limit);
    // Data lama hanya menyimpan nama. Jangan tebak pemilik jika ada nama kembar.
    const user = users.find((u) => u.id === cashierId);
    const uniqueName = user && users.filter((u) => u.name === user.name).length === 1;
    return transactions.filter((tx) => tx.cashierId === cashierId ||
      (!('cashierId' in tx) && uniqueName && tx.cashier === user.name)).reverse().slice(0, limit);
  }

  async createSale(payload) {
    return processSale(this.store, payload);
  }

  async getIngredients() {
    return this.store.state.ingredients;
  }

  async restockIngredient(payload) {
    return restockIngredient(this.store, payload);
  }

  async getFinanceSummary(days = 30) {
    const summary = generateIncomeStatement(this.store, { days });
    return {
      summary,
      expenses: [...this.store.state.expenses].reverse(),
    };
  }

  async recordExpense(payload) {
    return recordExpense(this.store, payload);
  }

  async exportFinanceCsv(days = 30) {
    const statement = generateIncomeStatement(this.store, { days });
    return exportIncomeStatementCsv(statement);
  }

  async getStockForecast(horizonDays = 7) {
    return generateStockForecast(this.store, { horizonDays });
  }

  async chatFinancial({ message, geminiApiKey = '' }) {
    return answerFinancialQuery(this.store, { message, geminiApiKey });
  }

  async getAuditLogs() {
    return this.store.state.auditLogs;
  }

  async resetDemo() {
    this.store.reset();
  }
}
