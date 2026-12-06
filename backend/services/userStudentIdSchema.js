const ensureUsersStudentIdColumn = async (pool) => {
  const [studentIdColumnRows] = await pool.query(
    `
      SELECT COUNT(*) AS column_count
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'users'
        AND COLUMN_NAME = 'student_id'
    `
  );

  if (Number(studentIdColumnRows[0]?.column_count || 0) === 0) {
    await pool.query('ALTER TABLE users ADD COLUMN student_id VARCHAR(20) NULL AFTER name');
  }

  const [uniqueIndexRows] = await pool.query(
    `
      SELECT COUNT(*) AS index_count
      FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'users'
        AND COLUMN_NAME = 'student_id'
        AND NON_UNIQUE = 0
    `
  );

  if (Number(uniqueIndexRows[0]?.index_count || 0) === 0) {
    await pool.query('ALTER TABLE users ADD UNIQUE KEY uniq_users_student_id (student_id)');
  }
};

module.exports = { ensureUsersStudentIdColumn };
