import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Card,
  CardContent,
  Typography,
  Box,
  Chip,
  Stack,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import MenuBookIcon from '@mui/icons-material/MenuBook';

const sections = [
  {
    title: 'Адреса опроса тикетов',
    file: '.env → NBKI_TICKET_BASE_URLS, NBKI_OUT_PATH',
    body: `Площадки для скачивания тикетов задаются списком через запятую:
NBKI_TICKET_BASE_URLS=https://reports.demo.nbki.ru,https://icrs.demo.nbki.ru
NBKI_OUT_PATH=/inout/outGUTDF

Логика формирования URL: backend/src/utils/filename.js
Опрос всех площадок параллельно: backend/src/services/nbkiService.js → fetchTicket()`,
  },
  {
    title: 'Адрес отправки XML',
    file: '.env → NBKI_BASE_URL, NBKI_UPLOAD_PATH, NBKI_UPLOAD_PATHNM',
    body: `NBKI_BASE_URL=https://reports.demo.nbki.ru
NBKI_UPLOAD_PATH=/inout/cgi-bin/uploadvb.cgi
NBKI_UPLOAD_PATHNM=uploadGUTDF

Отправка через curl-cprocsp: backend/src/services/nbkiService.js`,
  },
  {
    title: 'Сертификаты и криптография',
    file: '.env → NBKI_CURL_CPROCSP_*, SIGN_CERT, ENCRYPT_CERT, DECRYPT_THUMBPRINT',
    body: `TLS + клиентский сертификат для curl-cprocsp:
  NBKI_CURL_CPROCSP_CERT — thumbprint клиентского сертификата
  NBKI_CURL_CPROCSP_INSECURE=true — --insecure

Подпись/шифрование XML (CryptoArm):
  SIGN_CERT, ENCRYPT_CERT, CRYPTOARM_BIN, TSP_URL

Расшифровка тикетов:
  CRYPTCP_BIN, DECRYPT_THUMBPRINT`,
  },
  {
    title: 'Интервалы опроса',
    file: '.env → TICKET1_POLL_INTERVAL_MS, TICKET2_POLL_INTERVAL_MS',
    body: `TICKET1_POLL_INTERVAL_MS=60000   — тикет 1, 1 раз в минуту
TICKET2_POLL_INTERVAL_MS=300000  — тикет 2, 1 раз в 5 минут

Проверка лимита: backend/src/services/submissionStorage.js → canPollTicket()
Отображение в UI: frontend/src/App.jsx, TicketsSection.jsx`,
  },
  {
    title: 'Фронтенд',
    file: 'frontend/src/',
    body: `App.jsx — главная логика, автоопрос, ручной режим
components/UploadSection.jsx — отправка XML
components/TicketsSection.jsx — тикеты, адреса, стоп автоопроса
components/JournalSearchSection.jsx — поиск по журналу, скачивание папки
components/DocsSection.jsx — эта справка
api/client.js — HTTP-запросы к backend
theme.js — цвета и стиль MUI`,
  },
  {
    title: 'Журнал и данные',
    file: 'DATA_DIR/journal/{год}/{имя_xml}/',
    body: `В папке документа 3 файла:
  {имя}.zip
  {имя}_ticket1.zip
  {имя}_ticket2.zip

Сервис: backend/src/services/journalService.js
Поиск и ZIP-скачивание: GET /api/journal/search, /api/journal/download`,
  },
];

export default function DocsSection({ config }) {
  return (
    <Card>
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
          <MenuBookIcon color="primary" />
          <Typography variant="h6">Справка по проекту</Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Куда смотреть, если нужно поменять адреса, сертификаты, интервалы или UI.
        </Typography>

        {config?.nbkiTicketBaseUrls && (
          <Box sx={{ mb: 2 }}>
            <Typography variant="caption" color="text.secondary" display="block" gutterBottom>
              Текущие площадки опроса:
            </Typography>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
              {config.nbkiTicketBaseUrls.map((url) => (
                <Chip key={url} label={url} size="small" variant="outlined" />
              ))}
            </Stack>
          </Box>
        )}

        {sections.map((section) => (
          <Accordion key={section.title} disableGutters elevation={0} sx={{ '&:before': { display: 'none' } }}>
            <AccordionSummary expandIcon={<ExpandMoreIcon />}>
              <Box>
                <Typography fontWeight={600}>{section.title}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {section.file}
                </Typography>
              </Box>
            </AccordionSummary>
            <AccordionDetails>
              <Typography
                variant="body2"
                component="pre"
                sx={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', m: 0 }}
              >
                {section.body}
              </Typography>
            </AccordionDetails>
          </Accordion>
        ))}
      </CardContent>
    </Card>
  );
}
