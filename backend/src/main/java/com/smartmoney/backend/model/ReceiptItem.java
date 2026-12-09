package com.smartmoney.backend.model;

import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.persistence.*;
import lombok.Data;
import java.math.BigDecimal;

@Entity
@Table(name = "receipt_items")
@Data
public class ReceiptItem {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne
    @JoinColumn(name = "receipt_id", nullable = false)
    @JsonIgnore
    private Receipt receipt;

    @ManyToOne
    @JoinColumn(name = "category_id")
    private Category category;

    private String productName;
    private String specificTag;
    private BigDecimal price;
    private Integer quantity = 1;
}