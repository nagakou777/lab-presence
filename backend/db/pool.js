const mysql = require('mysql2/promise');

const dbConfig = {
  host: process.env.DB_HOST || 'db',
  user: process.env.DB_USER || 'lab_user',
  password: process.env.DB_PASSWORD || 'lab_password',
  database: process.env.DB_NAME || 'lab_status',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
};

const pool = mysql.createPool(dbConfig);

module.exports = { pool };
