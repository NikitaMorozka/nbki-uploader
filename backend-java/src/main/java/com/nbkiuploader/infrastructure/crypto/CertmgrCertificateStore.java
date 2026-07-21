package com.nbkiuploader.infrastructure.crypto;

import com.nbkiuploader.domain.port.CertificateStore;
import com.nbkiuploader.infrastructure.config.AppProperties;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Аналог parseCertmgrCertificates()/getCertmgrCertificates() в config.js. */
@Component
public class CertmgrCertificateStore implements CertificateStore {

    private static final Pattern SERIAL_LINE = Pattern.compile("^Serial\\s*:\\s*(.+)$", Pattern.CASE_INSENSITIVE);
    private static final Pattern SHA1_LINE = Pattern.compile("^SHA1 Thumbprint\\s*:\\s*(.+)$", Pattern.CASE_INSENSITIVE);
    private static final Pattern SEPARATOR_LINE = Pattern.compile("^=+$|^\\d+-+$");

    private final AppProperties properties;
    private List<CertificateInfo> cache;

    public CertmgrCertificateStore(AppProperties properties) {
        this.properties = properties;
    }

    @Override
    public synchronized List<CertificateInfo> listCertificates() {
        if (cache != null) {
            return cache;
        }
        try {
            ProcessRunner.Result result = ProcessRunner.run(
                    List.of(properties.certmgrBin(), "-list", "-all"), null, 10_000);
            if (!result.isSuccess()) {
                return List.of();
            }
            cache = parse(result.stdout());
            return cache;
        } catch (CryptoProcessException e) {
            return List.of();
        }
    }

    @Override
    public String resolveThumbprint(String value) {
        if (value == null || value.isBlank()) {
            return value;
        }
        String normalized = value.toLowerCase();
        List<CertificateInfo> certs = listCertificates();
        if (certs.isEmpty()) {
            return normalized;
        }
        return certs.stream()
                .filter(c -> normalized.equals(c.sha1()) || normalized.equals(c.serial()))
                .map(CertificateInfo::sha1)
                .findFirst()
                .orElse(normalized);
    }

    private List<CertificateInfo> parse(String output) {
        List<CertificateInfo> certs = new ArrayList<>();
        String serial = null;
        String sha1 = null;

        for (String rawLine : output.split("\\r?\\n")) {
            String line = rawLine.trim();
            if (line.isEmpty()) continue;

            if (SEPARATOR_LINE.matcher(line).matches()) {
                if (serial != null || sha1 != null) {
                    addIfHasSha1(certs, serial, sha1);
                }
                serial = null;
                sha1 = null;
                continue;
            }
            Matcher serialMatcher = SERIAL_LINE.matcher(line);
            if (serialMatcher.matches()) {
                serial = serialMatcher.group(1).trim().replaceFirst("^0[xX]", "").toLowerCase();
                continue;
            }
            Matcher sha1Matcher = SHA1_LINE.matcher(line);
            if (sha1Matcher.matches()) {
                sha1 = sha1Matcher.group(1).replaceAll("\\s+", "").toLowerCase();
            }
        }
        addIfHasSha1(certs, serial, sha1);
        return certs;
    }

    private void addIfHasSha1(List<CertificateInfo> certs, String serial, String sha1) {
        if (sha1 != null) {
            certs.add(new CertificateInfo(serial, sha1));
        }
    }
}
