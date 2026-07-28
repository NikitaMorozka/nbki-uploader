package com.nbkiuploader.domain.model;

import java.util.List;

/** Частичное обновление настроек НБКИ — аналог patch-объекта в nbkiSettingsService.updateSettings(). */
public record NbkiSettingsPatch(
        String signCert,
        String encryptCert,
        String decryptThumbprint,
        String curlCprocspCert,
        String baseUrl,
        String uploadPath,
        String uploadPathnm,
        List<String> ticketBaseUrls,
        String outPath,
        Integer afWatchMaxConcurrentJobs,
        Boolean expressAlertsEnabled,
        String expressUrl,
        String expressToken,
        String expressGroupChatId,
        String expressMentionUserHuid,
        String expressMentionUserName,
        NotificationLevel uploadNotifyLevel,
        NotificationLevel ticket1NotifyLevel,
        NotificationLevel ticket2NotifyLevel,
        AppLogLevel logLevel
) {
}
