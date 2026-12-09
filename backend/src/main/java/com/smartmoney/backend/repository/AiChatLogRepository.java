package com.smartmoney.backend.repository;

import com.smartmoney.backend.model.AiChatLog;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface AiChatLogRepository extends JpaRepository<AiChatLog, Long> {
    List<AiChatLog> findByUserIdOrderByCreatedAtAsc(Long userId);
}