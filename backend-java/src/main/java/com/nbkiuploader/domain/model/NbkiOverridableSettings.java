package com.nbkiuploader.domain.model;

import java.util.List;

/**
 * Поля НБКИ, изменяемые через страницу настроек — аналог OVERRIDABLE_FIELDS в
 * nbkiSettingsService.js (сертификаты и адреса отправки/опроса).
 */
public record NbkiOverridableSettings(
        String signCert,
        String encryptCert,
        String decryptThumbprint,
        String curlCprocspCert,
        String baseUrl,
        String uploadPath,
        String uploadPathnm,
        List<String> ticketBaseUrls,
        String outPath
) {
}
