CREATE TABLE IF NOT EXISTS services (
  id INT UNSIGNED PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description VARCHAR(255) NOT NULL,
  duration_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 60,
  CHECK (duration_minutes = 60)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS bookings (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  vk_id BIGINT UNSIGNED NOT NULL,
  service_id INT UNSIGNED NOT NULL,
  appointment_date DATE NOT NULL,
  appointment_time TIME NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at TIMESTAMP NULL DEFAULT NULL,
  active_slot TINYINT GENERATED ALWAYS AS
    (IF(cancelled_at IS NULL, 1, NULL)) STORED,
  UNIQUE KEY slot (appointment_date, appointment_time, active_slot),
  INDEX by_user (vk_id, cancelled_at, appointment_date),
  FOREIGN KEY (service_id) REFERENCES services(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO services (id,name,description) VALUES
  (1,'Консультация','Обсудим задачу и подберём программу занятий.'),
  (2,'Английский язык','Потренируем разговорную речь с преподавателем.'),
  (3,'Математика','Разберём сложные темы и решим задачи.'),
  (4,'Программирование','Напишем первую программу на JavaScript.')
ON DUPLICATE KEY UPDATE id = services.id;
