package com.smartmoney.backend.repository;

import com.smartmoney.backend.model.ReceiptItem;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.util.List;

public interface ReceiptItemRepository extends JpaRepository<ReceiptItem, Long> {

    // Receipt.date is a String (ISO-8601), so start/end are ISO Strings too.
    @Query("SELECT c.name, SUM(ri.price * ri.quantity) FROM ReceiptItem ri " +
           "JOIN ri.receipt r JOIN ri.category c " +
           "WHERE r.user.id = :userId AND r.date BETWEEN :start AND :end " +
           "GROUP BY c.name")
    List<Object[]> sumByCategoryAndDateRange(@Param("userId") Long userId,
                                             @Param("start") String start,
                                             @Param("end") String end);

    @Query("SELECT ri FROM ReceiptItem ri JOIN ri.receipt r " +
           "WHERE r.user.id = :userId " +
           "AND (:city IS NULL OR LOWER(r.city) = LOWER(:city)) " +
           "AND (:country IS NULL OR LOWER(r.country) = LOWER(:country)) " +
           "AND (:tag IS NULL OR LOWER(ri.specificTag) LIKE LOWER(CONCAT('%', :tag, '%')))")
    List<ReceiptItem> findByLocationAndTag(@Param("userId") Long userId,
                                           @Param("city") String city,
                                           @Param("country") String country,
                                           @Param("tag") String tag);
}
