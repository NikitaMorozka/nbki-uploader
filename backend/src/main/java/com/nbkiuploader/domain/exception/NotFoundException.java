package com.nbkiuploader.domain.exception;

/** Запрошенная сущность (документ, тикет и т.п.) не найдена. Слой domain/infrastructure
 *  не знает про HTTP — маппинг в статус-код делает web.exception.GlobalExceptionHandler. */
public class NotFoundException extends RuntimeException {

    public NotFoundException(String message) {
        super(message);
    }
}
