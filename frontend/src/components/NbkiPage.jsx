import UploadSection from './UploadSection';
import TicketsSection from './TicketsSection';
import { Card, CardContent, Typography, Box, Divider, Stack, Chip } from '@mui/material';

export default function NbkiPage({
  selectedFile,
  onFileSelect,
  onUpload,
  isUploading,
  lastUploadedFile,
  uploadSuccess,
  ticketCount,
  enabled,
  ticketStates,
  submission,
  ticketUrls,
  pollIntervals,
  onFetchTicket,
  onStopPolling,
  onDownload,
  ticketBaseUrls,
  config,
}) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <Card>
        <CardContent>
          <Typography variant="h6" gutterBottom>
            Спецификация интеграции НБКИ
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            На этой странице собраны требования НБКИ для отправки файлов, подписи и получения тикетов.
          </Typography>

          <Stack spacing={2}>
            <Box>
              <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>
                Подпись файла
              </Typography>
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
                Формат отправляемой подписи: <strong>.SIG</strong>
                {'\n'}Кодировка подписи: <strong>DER</strong>
                {'\n'}Стандарт подписи: <strong>CAdES-Т</strong> (с timestamp)
                {'\n'}Служба штампов времени (TSP): <strong>{config?.tspUrl || 'http://qs.cryptopro.ru/tsp/tsp.srf'}</strong>
              </Typography>
            </Box>

            <Divider />

            <Box>
              <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>
                Отправка файла в НБКИ
              </Typography>
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
                Выполняется POST или PUT на адрес:
                {'\n'}https://reports.test-alfa.nbki.ru/af/v1/file/{'{имя направляемого файла}'}
                {'\n'}
                Обязательные заголовки:
                {'\n'}- Content-Type: application/octet-stream
                {'\n'}- Content-Length: размер передаваемого файла в байтах
                {'\n'}- X-Mrpa: опционально, если используется машиночитаемая доверенность (МЧД)
              </Typography>
            </Box>

            <Divider />

            <Box>
              <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>
                Ответы сервера
              </Typography>
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
                200 — файл принят, возвращается подписанный архив .zst или XML-извещение.
                {'\n'}4xx / 5xx — ошибка, тело ответа содержит JSON с описанием и request-uuid.
              </Typography>
            </Box>

            <Box>
              <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>
                Получение извещений
              </Typography>
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
                Извещение о получении/отклонении доступно по ссылке:
                {'\n'}https://reports.test-alfa.nbki.ru/af/v1/file/[имя_исходного_файла]_TICKET1.ZST.[расширение]
                {'\n'}Ответное извещение о принятии/частичном принятии/непринятии —
                {'\n'}https://reports.test-alfa.nbki.ru/af/v1/file/[имя_исходного_файла]_TICKET2.ZST.[расширение]
                {'\n'}
                Нельзя опрашивать чаще 1 раза в минуту. Если тикет ещё не готов, сервер может возвращать 404.
              </Typography>
            </Box>

            <Divider />

            <Box>
              <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>
                Сертификаты и ключи
              </Typography>
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
                Сертификаты не хранятся в репозитории. Укажите thumbprint и пути в .env:
                {'\n'}- NBKI_CURL_CPROCSP_CERT — thumbprint клиентского сертификата для двухсторонней аутентификации
                {'\n'}- SIGN_CERT — thumbprint сертификата для подписи файла
                {'\n'}- ENCRYPT_CERT — thumbprint сертификата для шифрования ZIP
                {'\n'}- DECRYPT_THUMBPRINT — thumbprint для расшифровки ответных тикетов
                {'\n'}
                Адреса и параметры берутся из основной страницы и конфигурации проекта.
              </Typography>
            </Box>
          </Stack>
        </CardContent>
      </Card>

      <UploadSection
        selectedFile={selectedFile}
        onFileSelect={onFileSelect}
        onUpload={onUpload}
        isUploading={isUploading}
        lastUploadedFile={lastUploadedFile}
        uploadSuccess={uploadSuccess}
      />

      <TicketsSection
        ticketCount={ticketCount}
        enabled={enabled}
        ticketStates={ticketStates}
        submission={submission}
        ticketUrls={ticketUrls}
        pollIntervals={pollIntervals}
        onFetchTicket={onFetchTicket}
        onStopPolling={onStopPolling}
        onDownload={onDownload}
        ticketBaseUrls={ticketBaseUrls}
      />
    </Box>
  );
}
