package com.smartmoney.backend.repository;

import com.smartmoney.backend.model.Receipt;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface ReceiptRepository extends JpaRepository<Receipt, Long> {
    List<Receipt> findByUserIdOrderByDateDesc(Long userId);
    List<Receipt> findByUserIdAndCityIgnoreCase(Long userId, String city);
    List<Receipt> findByUserIdAndCountryIgnoreCase(Long userId, String country);
}