export function withImmediateTransaction(db, operation) {
  if (!db || typeof db.exec !== 'function') throw new Error('database handle is required');
  if (typeof operation !== 'function') throw new Error('transaction operation must be a function');
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = operation();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw error;
  }
}
