// What the window of a saved file says, in the language of the document. It is here and not with the texts of the
// interface: every file carries it, and those texts are not in a file.
import { fromRight } from '../../document/src/content';

/** Short ones, for a bar on a narrow screen. */
export interface ReaderWords {
  /** The language these are in, for the reader's `lang`. */
  lang: string;
  contents: string; previous: string; next: string;
  /** The page number, and the view of one page. */
  page: string;
  view: string; scroll: string; pair: string;
  print: string; printHint: string;
  about: string; aboutText: string;
  close: string;
}

const HE: ReaderWords = {
  lang: 'he', contents: 'תוכן העניינים', previous: 'הקודם', next: 'הבא', page: 'עמוד', view: 'תצוגה', scroll: 'גלילה', pair: 'זוג עמודים',
  print: 'הדפסה', printHint: 'הדפסה, או שמירה כ־PDF בחלון ההדפסה של הדפדפן',
  about: 'אודות ורישיונות', aboutText: 'המסמך מוצג במציג של PageHTML, מאת Yechiel Ben David, שנמצא בתוך הקובץ. אלה הרישיונות שלו ושל הרכיבים שבו:', close: 'סגירה',
};
const EN: ReaderWords = {
  lang: 'en', contents: 'Contents', previous: 'Previous', next: 'Next', page: 'Page', view: 'View', scroll: 'Scroll', pair: 'Two pages',
  print: 'Print', printHint: 'Print, or save as PDF in the browser’s print window',
  about: 'About and licences', aboutText: 'This document is shown by the PageHTML renderer, by Yechiel Ben David, which is in the file itself. These are its licence and those of what it is made with:', close: 'Close',
};
const AR: ReaderWords = {
  lang: 'ar', contents: 'جدول المحتويات', previous: 'السابق', next: 'التالي', page: 'صفحة', view: 'عرض', scroll: 'تمرير', pair: 'صفحتان',
  print: 'طباعة', printHint: 'الطباعة، أو الحفظ بتنسيق PDF من نافذة الطباعة في المتصفح',
  about: 'حول العارض والتراخيص', aboutText: 'يُعرض هذا المستند بعارض PageHTML من إعداد Yechiel Ben David، وهو موجود داخل الملف نفسه. هذه تراخيصه وتراخيص المكوّنات التي فيه:', close: 'إغلاق',
};
const DE: ReaderWords = {
  lang: 'de', contents: 'Inhalt', previous: 'Zurück', next: 'Weiter', page: 'Seite', view: 'Ansicht', scroll: 'Scrollen', pair: 'Zwei Seiten',
  print: 'Drucken', printHint: 'Drucken oder im Druckfenster des Browsers als PDF speichern',
  about: 'Info und Lizenzen', aboutText: 'Dieses Dokument wird vom PageHTML-Renderer von Yechiel Ben David angezeigt, der in der Datei selbst enthalten ist. Das sind seine Lizenz und die Lizenzen seiner Komponenten:', close: 'Schließen',
};
const ES: ReaderWords = {
  lang: 'es', contents: 'Contenido', previous: 'Anterior', next: 'Siguiente', page: 'Página', view: 'Vista', scroll: 'Continua', pair: 'Dos páginas',
  print: 'Imprimir', printHint: 'Imprimir, o guardar como PDF en la ventana de impresión del navegador',
  about: 'Información y licencias', aboutText: 'Este documento se muestra con el visor de PageHTML, de Yechiel Ben David, que está dentro del propio archivo. Estas son su licencia y las de sus componentes:', close: 'Cerrar',
};
const FR: ReaderWords = {
  lang: 'fr', contents: 'Sommaire', previous: 'Précédent', next: 'Suivant', page: 'Page', view: 'Affichage', scroll: 'Défilement', pair: 'Deux pages',
  print: 'Imprimer', printHint: 'Imprimer, ou enregistrer en PDF dans la fenêtre d’impression du navigateur',
  about: 'À propos et licences', aboutText: 'Ce document est affiché par le moteur de rendu PageHTML, de Yechiel Ben David, qui se trouve dans le fichier lui-même. Voici sa licence et celles de ses composants :', close: 'Fermer',
};
const PT: ReaderWords = {
  lang: 'pt-BR', contents: 'Sumário', previous: 'Anterior', next: 'Próximo', page: 'Página', view: 'Exibir', scroll: 'Rolagem', pair: 'Duas páginas',
  print: 'Imprimir', printHint: 'Imprimir ou salvar como PDF na janela de impressão do navegador',
  about: 'Informações e licenças', aboutText: 'Este documento é exibido pelo visualizador do PageHTML, de Yechiel Ben David, que está dentro do próprio arquivo. Estas são a licença dele e as dos seus componentes:', close: 'Fechar',
};
const RU: ReaderWords = {
  lang: 'ru', contents: 'Оглавление', previous: 'Назад', next: 'Далее', page: 'Страница', view: 'Вид', scroll: 'Прокрутка', pair: 'Две страницы',
  print: 'Печать', printHint: 'Напечатать или сохранить как PDF в окне печати браузера',
  about: 'Сведения и лицензии', aboutText: 'Этот документ показывает средство просмотра PageHTML, автор Yechiel Ben David. Оно находится в самом файле. Вот его лицензия и лицензии его компонентов:', close: 'Закрыть',
};
const ALL: Record<string, ReaderWords> = { he: HE, iw: HE, en: EN, ar: AR, de: DE, es: ES, fr: FR, pt: PT, ru: RU };

/**
 * The words for a document: of the language its `html` says. One that says none, or a language that runs the other way than
 * its text does (a file from Word may be said to be in Hebrew, whatever it holds), is by the text: Hebrew from the right,
 * English from the left. English for a language we have no words in.
 */
export function readerWords(lang: string, rtl: boolean): ReaderWords {
  const said = lang.trim().toLowerCase();
  if (!said || fromRight(said) !== rtl) return rtl ? HE : EN;
  return ALL[said.split(/[-_]/)[0]] ?? EN;
}
