package com.nbkiuploader.infrastructure.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.nbkiuploader.domain.model.NbkiOverridableSettings;
import com.nbkiuploader.domain.model.NbkiSettingsPatch;
import com.nbkiuploader.domain.port.CertificateStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

/**
 * Живые (runtime-переопределяемые) значения сертификатов и адресов НБКИ — аналог трюка с
 * мутацией общего singleton config в nbkiSettingsService.js. В Java конфиг из application.yml
 * ({@link AppProperties}) неизменяем, поэтому все места, что раньше читали эти 9 полей из
 * AppProperties, теперь читают их отсюда — изменения на странице настроек становятся видны
 * сразу, без перезапуска, точно как в Node-версии.
 */
@Component
public class NbkiRuntimeSettings {

    private static final Logger log = LoggerFactory.getLogger(NbkiRuntimeSettings.class);

    private final Path settingsPath;
    private final AppProperties properties;
    private final CertificateStore certificateStore;
    private final ObjectMapper objectMapper;
    private volatile NbkiOverridableSettings current;

    public NbkiRuntimeSettings(AppProperties properties, CertificateStore certificateStore, ObjectMapper objectMapper) {
        this.properties = properties;
        this.certificateStore = certificateStore;
        this.objectMapper = objectMapper;
        this.settingsPath = Path.of(properties.dataDir()).resolve("nbki-settings.json");
        this.current = loadInitial();
    }

    private static final int MIN_AF_WATCH_CONCURRENT_JOBS = 1;
    private static final int MAX_AF_WATCH_CONCURRENT_JOBS = 50;

    private NbkiOverridableSettings envDefaults() {
        return new NbkiOverridableSettings(
                properties.signCert(), properties.encryptCert(), properties.decryptThumbprint(),
                properties.curlCprocspCert(), properties.baseUrl(), properties.uploadPath(),
                properties.uploadPathnm(), properties.ticketBaseUrls(), properties.outPath(),
                properties.af().watchMaxConcurrentJobs());
    }

    private NbkiOverridableSettings loadInitial() {
        NbkiOverridableSettings defaults = envDefaults();
        if (!Files.exists(settingsPath)) {
            return defaults;
        }
        try {
            NbkiOverridableSettings saved = objectMapper.readValue(settingsPath.toFile(), NbkiOverridableSettings.class);
            log.info("NBKI настройки: применены сохранённые значения: settingsPath={}", settingsPath);
            return applyNonBlank(defaults, saved);
        } catch (IOException e) {
            log.warn("NBKI настройки: не удалось прочитать файл настроек: {}", e.getMessage());
            return defaults;
        }
    }

    private NbkiOverridableSettings applyNonBlank(NbkiOverridableSettings base, NbkiOverridableSettings saved) {
        return new NbkiOverridableSettings(
                nonBlankOr(saved.signCert(), base.signCert()),
                nonBlankOr(saved.encryptCert(), base.encryptCert()),
                nonBlankOr(saved.decryptThumbprint(), base.decryptThumbprint()),
                nonBlankOr(saved.curlCprocspCert(), base.curlCprocspCert()),
                nonBlankOr(saved.baseUrl(), base.baseUrl()),
                nonBlankOr(saved.uploadPath(), base.uploadPath()),
                nonBlankOr(saved.uploadPathnm(), base.uploadPathnm()),
                saved.ticketBaseUrls() != null && !saved.ticketBaseUrls().isEmpty() ? saved.ticketBaseUrls() : base.ticketBaseUrls(),
                nonBlankOr(saved.outPath(), base.outPath()),
                saved.afWatchMaxConcurrentJobs() > 0 ? saved.afWatchMaxConcurrentJobs() : base.afWatchMaxConcurrentJobs()
        );
    }

    private String nonBlankOr(String value, String fallback) {
        return value != null && !value.isBlank() ? value : fallback;
    }

    // Аксессоры для потребителей (CryptCpSigner, CurlCprocspNbkiTransport, use case'ы, контроллеры).
    public String signCert() {
        return current.signCert();
    }

    public String encryptCert() {
        return current.encryptCert();
    }

    public String decryptThumbprint() {
        return current.decryptThumbprint();
    }

    public String curlCprocspCert() {
        return current.curlCprocspCert();
    }

    public String baseUrl() {
        return current.baseUrl();
    }

    public String uploadPath() {
        return current.uploadPath();
    }

    public String uploadPathnm() {
        return current.uploadPathnm();
    }

    public List<String> ticketBaseUrls() {
        return current.ticketBaseUrls();
    }

    public String outPath() {
        return current.outPath();
    }

    /** Сколько документов AF отправляются параллельно (лимит внешних процессов cryptcp/zstd). */
    public int afWatchMaxConcurrentJobs() {
        return current.afWatchMaxConcurrentJobs();
    }

    public NbkiOverridableSettings getSettings() {
        return current;
    }

    public List<CertificateStore.CertificateInfo> getCertificates() {
        return certificateStore.listCertificates();
    }

    /** Пароль на изменение настроек — задаётся NBKI_SETTINGS_PASSWORD в конфиге. */
    public boolean verifyPassword(String password) {
        return password != null && !password.isEmpty() && password.equals(properties.settingsPassword());
    }

    public synchronized NbkiOverridableSettings updateSettings(NbkiSettingsPatch patch) {
        current = new NbkiOverridableSettings(
                patch.signCert() != null ? normalizeThumbprint(patch.signCert(), current.signCert()) : current.signCert(),
                patch.encryptCert() != null ? normalizeThumbprint(patch.encryptCert(), current.encryptCert()) : current.encryptCert(),
                patch.decryptThumbprint() != null ? normalizeThumbprint(patch.decryptThumbprint(), current.decryptThumbprint()) : current.decryptThumbprint(),
                patch.curlCprocspCert() != null ? normalizeThumbprint(patch.curlCprocspCert(), current.curlCprocspCert()) : current.curlCprocspCert(),
                trimmedOrCurrent(patch.baseUrl(), current.baseUrl(), true),
                trimmedOrCurrent(patch.uploadPath(), current.uploadPath(), false),
                trimmedOrCurrent(patch.uploadPathnm(), current.uploadPathnm(), false),
                nonEmptyListOrCurrent(patch.ticketBaseUrls(), current.ticketBaseUrls()),
                trimmedOrCurrent(patch.outPath(), current.outPath(), false),
                clampConcurrentJobsOrCurrent(patch.afWatchMaxConcurrentJobs(), current.afWatchMaxConcurrentJobs())
        );
        persist();
        log.info("NBKI настройки: обновлены");
        return current;
    }

    public synchronized NbkiOverridableSettings resetToDefaults() {
        current = envDefaults();
        try {
            Files.deleteIfExists(settingsPath);
        } catch (IOException ignored) {
            // не критично
        }
        log.info("NBKI настройки: сброшены к значениям по умолчанию");
        return current;
    }

    private List<String> nonEmptyListOrCurrent(List<String> patchValue, List<String> currentValue) {
        if (patchValue == null) return currentValue;
        List<String> cleaned = patchValue.stream().map(String::trim).filter(s -> !s.isEmpty()).toList();
        return cleaned.isEmpty() ? currentValue : cleaned;
    }

    private String trimmedOrCurrent(String value, String currentValue, boolean stripTrailingSlash) {
        if (value == null) return currentValue;
        String trimmed = value.trim();
        if (trimmed.isEmpty()) return currentValue;
        return stripTrailingSlash ? trimTrailingSlash(trimmed) : trimmed;
    }

    private String trimTrailingSlash(String value) {
        return value.endsWith("/") ? value.substring(0, value.length() - 1) : value;
    }

    private int clampConcurrentJobsOrCurrent(Integer value, int currentValue) {
        if (value == null) return currentValue;
        return Math.max(MIN_AF_WATCH_CONCURRENT_JOBS, Math.min(MAX_AF_WATCH_CONCURRENT_JOBS, value));
    }

    private String normalizeThumbprint(String value, String fallback) {
        String hexOnly = value.replaceAll("\\s+", "").replaceAll("[^0-9A-Fa-f]", "");
        if (hexOnly.isEmpty()) {
            return fallback;
        }
        return certificateStore.resolveThumbprint(hexOnly);
    }

    private void persist() {
        try {
            Files.createDirectories(settingsPath.getParent());
            objectMapper.writerWithDefaultPrettyPrinter().writeValue(settingsPath.toFile(), current);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
