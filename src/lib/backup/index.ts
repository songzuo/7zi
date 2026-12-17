/**
 * Backup System - Main Module
 * Provides comprehensive backup and restore functionality
 */

export { createBackup, listBackups, getBackup, deleteBackup, restoreBackup } from './backup-core'
// R284-C：备份完整性校验
export { verifyBackupIntegrity } from './backup-core'
export type { BackupIntegrityResult } from './backup-core'
export {
  scheduleBackup,
  getScheduledBackups,
  cancelScheduledBackup,
  runScheduledBackups,
} from './scheduler'
export { exportData, importData, exportToCSV, importFromCSV } from './data-export'
export { compressBackup, decompressBackup } from './compression'
export { encryptBackup, decryptBackup } from './encryption'
export { BackupManager } from './manager'
export * from './types'
