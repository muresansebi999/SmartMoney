package com.smartmoney.backend.repository;

import com.smartmoney.backend.model.ManualTransaction;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface ManualTransactionRepository extends JpaRepository<ManualTransaction, Long> {
    List<ManualTransaction> findByUserIdOrderByDateDesc(Long userId);
}